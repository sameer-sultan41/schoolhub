"""What `approver_for` loads about a user for one approve key."""

from __future__ import annotations

import uuid

from django.test import TestCase

from apps.school_organization.tests.factories import TenantFactory, UserFactory, grant
from core.approvals.approvers import approver_for
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

KEY = "hr.leave-request.approve"
OTHER_KEY = "fees.report.view"


class ApproverForTests(TestCase):
    def setUp(self) -> None:
        self.tenant = TenantFactory()
        self.campus_id = uuid.uuid4()
        with tenant_context(self.tenant.id):
            self.user = UserFactory(tenant=self.tenant)
            self.role = grant(self.user, KEY, scope=RecordScope.CAMPUS, scope_ref=self.campus_id)

    def test_reaches_only_the_campus_its_key_is_scoped_to(self) -> None:
        with tenant_context(self.tenant.id):
            approver = approver_for(self.user.pk, permission=KEY)

        self.assertTrue(approver.reaches_campus(self.campus_id))
        self.assertFalse(approver.reaches_campus(uuid.uuid4()))
        self.assertFalse(approver.reaches_campus(None))
        self.assertEqual(approver.role_ids, {self.role.pk})

    def test_scopes_are_read_for_the_named_permission(self) -> None:
        with tenant_context(self.tenant.id):
            grant(self.user, OTHER_KEY, scope=RecordScope.ALL)
            other_campus = uuid.uuid4()

            self.assertTrue(
                approver_for(self.user.pk, permission=OTHER_KEY).reaches_campus(other_campus)
            )
            self.assertFalse(
                approver_for(self.user.pk, permission=KEY).reaches_campus(other_campus)
            )

    def test_an_inactive_user_has_no_scopes_and_no_roles(self) -> None:
        with tenant_context(self.tenant.id):
            self.user.is_active = False
            self.user.save(update_fields=["is_active"])
            approver = approver_for(self.user.pk, permission=KEY)

        self.assertEqual(approver.approve_scopes, {})
        self.assertEqual(approver.role_ids, frozenset())
