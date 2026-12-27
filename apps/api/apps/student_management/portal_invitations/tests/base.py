"""A school with the portal on, and one enrolled child."""

from __future__ import annotations

import datetime

from django.utils import timezone

from apps.student_management.models import Guardian
from apps.student_management.portal_invitations.review import with_invite_state
from apps.student_management.tests.base import StudentManagementAPITestCase
from apps.student_management.tests.factories import enable_feature
from apps.student_management.tests.portal_helpers import (
    PORTAL_FEATURE,
    enrolled_student,
    linked_guardian,
)
from core.rbac.invitations.services import create_invited_user
from core.rbac.models import Invitation, User
from core.tenancy.context import tenant_context


class PortalInvitationTestCase(StudentManagementAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        enable_feature(self.tenant, PORTAL_FEATURE)
        with tenant_context(self.tenant.id):
            self.student = enrolled_student(self.tenant, self.campus)

    def guardian(self, email: str | None = "parent@example.test", **link) -> Guardian:
        with tenant_context(self.tenant.id):
            return linked_guardian(self.tenant, self.student, email=email, **link)

    def pending(self, guardian: Guardian, *, email: str = "", hours: int = 1, **fields) -> User:
        """An account nobody has used, whose invitation ends in `hours`."""
        with tenant_context(self.tenant.id):
            user = create_invited_user(
                tenant_id=self.tenant.id,
                email=email or guardian.email or "",
                first_name=guardian.first_name,
                last_name=guardian.last_name,
            )
            guardian.user_id = user.pk
            guardian.save(update_fields=["user_id"])
            Invitation.objects.create(
                tenant=self.tenant,
                user=user,
                kind="guardian",
                expires_at=timezone.now() + datetime.timedelta(hours=hours),
                **fields,
            )
        return user

    def review(self, guardian: Guardian) -> tuple[str, str]:
        """(state, problem) as the list works them out."""
        with tenant_context(self.tenant.id):
            row = with_invite_state(
                Guardian.objects.filter(pk=guardian.pk), tenant_id=self.tenant.id
            ).get()
        return row.invite_state, row.invite_problem
