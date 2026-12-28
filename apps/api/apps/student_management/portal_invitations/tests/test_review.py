"""Which guardians the review list calls sendable, and why the others are not."""

from __future__ import annotations

import datetime

from django.utils import timezone

from apps.school_organization.tests.factories import TenantFactory, UserFactory, grant
from apps.staff_management.tests.factories import StaffFactory
from apps.student_management.models import StudentGuardian
from apps.student_management.portal_invitations.review import (
    opened_child_ids,
    review_version,
)
from apps.student_management.portal_invitations.tests.base import PortalInvitationTestCase
from apps.student_management.tests.factories import GuardianFactory, StudentGuardianFactory
from apps.student_management.tests.portal_helpers import enrolled_student, portal_account
from core.rbac.models import Invitation
from core.tenancy.context import tenant_context


class InviteStateTests(PortalInvitationTestCase):
    def test_a_guardian_never_invited_is_ready(self) -> None:
        self.assertEqual(self.review(self.guardian()), ("ready", ""))

    def test_a_live_invitation_is_invited(self) -> None:
        guardian = self.guardian()
        self.pending(guardian)

        self.assertEqual(self.review(guardian), ("invited", ""))

    def test_an_expired_invitation_can_be_resent(self) -> None:
        guardian = self.guardian()
        self.pending(guardian, hours=-1)

        self.assertEqual(self.review(guardian), ("resend", ""))

    def test_an_undelivered_invitation_can_be_resent(self) -> None:
        guardian = self.guardian()
        self.pending(guardian, send_failed_at=timezone.now())

        self.assertEqual(self.review(guardian), ("resend", ""))

    def test_a_signed_in_guardian_is_active(self) -> None:
        guardian = self.guardian()
        with tenant_context(self.tenant.id):
            portal_account(guardian, active=True)

        self.assertEqual(self.review(guardian), ("active", ""))

    def test_an_ended_account_is_inactive(self) -> None:
        guardian = self.guardian()
        with tenant_context(self.tenant.id):
            portal_account(guardian, active=False)

        self.assertEqual(self.review(guardian), ("inactive", ""))

    def test_an_accepted_invitation_means_the_account_was_used(self) -> None:
        guardian = self.guardian()
        user = self.pending(guardian, hours=-1)
        with tenant_context(self.tenant.id):
            earlier = Invitation.objects.create(
                tenant=self.tenant,
                user=user,
                kind="guardian",
                expires_at=timezone.now() - datetime.timedelta(days=2),
                accepted_at=timezone.now() - datetime.timedelta(days=3),
            )
            # `portal_status` reads the newest one, which must stay the expired one.
            Invitation.objects.filter(pk=earlier.pk).update(
                created_at=timezone.now() - datetime.timedelta(days=5)
            )

        self.assertEqual(self.review(guardian), ("inactive", ""))

    def test_an_account_used_before_is_inactive_even_after_an_expired_reinvite(self) -> None:
        guardian = self.guardian()
        user = self.pending(guardian, email="old@example.test", hours=-1)
        user.set_password("test-password-portal-12345")
        user.save(update_fields=["password"])

        self.assertEqual(self.review(guardian), ("inactive", ""))


class InviteProblemTests(PortalInvitationTestCase):
    def test_no_email(self) -> None:
        for email in (None, ""):
            with self.subTest(email=email):
                self.assertEqual(self.review(self.guardian(email)), ("problem", "no_email"))

    def test_a_child_without_portal_access_is_not_enough(self) -> None:
        guardian = self.guardian(has_portal_access=False)

        self.assertEqual(self.review(guardian), ("problem", "not_eligible"))

    def test_a_staff_members_address_is_in_use(self) -> None:
        UserFactory(tenant=self.tenant, email="teacher@example.test")

        guardian = self.guardian("teacher@example.test")

        self.assertEqual(self.review(guardian), ("problem", "email_in_use"))

    def test_addresses_compare_without_case_or_spaces(self) -> None:
        UserFactory(tenant=self.tenant, email="teacher@example.test")

        guardian = self.guardian(" Teacher@Example.test ")

        self.assertEqual(self.review(guardian), ("problem", "email_in_use"))

    def test_another_schools_account_does_not_count(self) -> None:
        UserFactory(tenant=TenantFactory(), email="parent@example.test")

        self.assertEqual(self.review(self.guardian()), ("ready", ""))

    def test_a_guardians_own_pending_account_is_not_in_use(self) -> None:
        guardian = self.guardian("Parent@example.test")
        self.pending(guardian, email="parent@example.test", hours=-1)

        self.assertEqual(self.review(guardian), ("resend", ""))

    def test_a_corrected_address_that_clashes_blocks_a_resend(self) -> None:
        UserFactory(tenant=self.tenant, email="teacher@example.test")
        guardian = self.guardian("teacher@example.test")
        self.pending(guardian, email="mistyped@example.test", hours=-1)

        self.assertEqual(self.review(guardian), ("problem", "email_in_use"))

    def test_a_login_with_a_staff_role_is_in_use(self) -> None:
        guardian = self.guardian()
        grant(self.pending(guardian, hours=-1), "students.student.view")

        self.assertEqual(self.review(guardian), ("problem", "email_in_use"))

    def test_a_login_linked_to_staff_is_in_use(self) -> None:
        guardian = self.guardian()
        user = self.pending(guardian, hours=-1)
        with tenant_context(self.tenant.id):
            StaffFactory(tenant=self.tenant, campus=self.campus, user_id=user.pk)

        self.assertEqual(self.review(guardian), ("problem", "email_in_use"))

    def test_two_parents_sharing_an_address_are_both_blocked(self) -> None:
        first, second = self.guardian(), self.guardian("PARENT@example.test")

        self.assertEqual(self.review(first), ("problem", "email_shared"))
        self.assertEqual(self.review(second), ("problem", "email_shared"))

    def test_an_ineligible_guardian_does_not_block_a_shared_address(self) -> None:
        guardian = self.guardian()
        self.guardian(has_portal_access=False)

        self.assertEqual(self.review(guardian), ("ready", ""))

    def test_a_parent_signed_in_at_another_address_does_not_block(self) -> None:
        guardian, other = self.guardian(), self.guardian()
        with tenant_context(self.tenant.id):
            portal_account(other, active=True)

        self.assertEqual(self.review(guardian), ("ready", ""))


class ReviewVersionTests(PortalInvitationTestCase):
    def version(self, guardian) -> str:
        with tenant_context(self.tenant.id):
            guardian.refresh_from_db()
            opened = opened_child_ids([guardian.pk])
        return review_version(guardian, child_ids=opened.get(guardian.pk, []))

    def test_the_version_changes_with_the_address_and_each_child(self) -> None:
        guardian = self.guardian()
        seen = [self.version(guardian)]
        with tenant_context(self.tenant.id):
            guardian.email = "corrected@example.test"
            guardian.save(update_fields=["email"])
        seen.append(self.version(guardian))
        with tenant_context(self.tenant.id):
            sibling = enrolled_student(self.tenant, self.campus)
            link = StudentGuardianFactory(
                tenant=self.tenant, student=sibling, guardian=guardian, has_portal_access=False
            )
        self.assertEqual(self.version(guardian), seen[-1])
        with tenant_context(self.tenant.id):
            StudentGuardian.objects.filter(pk=link.pk).update(has_portal_access=True)
        seen.append(self.version(guardian))

        self.assertEqual(len(set(seen)), 3)

    def test_the_version_ignores_a_phone_change(self) -> None:
        guardian = self.guardian()
        before = self.version(guardian)
        with tenant_context(self.tenant.id):
            guardian.phone = "0300 7654321"
            guardian.save()

        self.assertEqual(self.version(guardian), before)

    def test_a_guardian_without_children_or_email_still_gets_a_version(self) -> None:
        with tenant_context(self.tenant.id):
            guardian = GuardianFactory(tenant=self.tenant, email=None)

        self.assertEqual(len(self.version(guardian)), 64)
