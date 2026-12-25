"""What `approver_for` and `approvers_for` load about users for one approve key."""

from __future__ import annotations

import uuid

from django.test import TestCase
from django.utils import timezone

from apps.school_organization.tests.factories import TenantFactory, UserFactory, grant
from core.approvals.approvers import approver_for, approvers_for
from core.rbac.models import RecordScope, UserRole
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


class ApproversForTests(TestCase):
    def setUp(self) -> None:
        self.tenant = TenantFactory()

    def user(self, *keys: str, **scope):
        user = UserFactory(tenant=self.tenant)
        if keys:
            grant(user, *keys, **scope)
        return user

    def test_each_user_reads_as_approver_for_reads_them(self) -> None:
        with tenant_context(self.tenant.id):
            campuses = [uuid.uuid4(), uuid.uuid4()]
            two_campuses = self.user(KEY, scope=RecordScope.CAMPUS, scope_ref=campuses[0])
            grant(two_campuses, KEY, scope=RecordScope.CAMPUS, scope_ref=campuses[1])
            grant(two_campuses, OTHER_KEY)
            inactive = self.user(KEY)
            inactive.is_active = False
            inactive.save(update_fields=["is_active"])
            removed = self.user(KEY)
            UserRole.objects.filter(user=removed).update(deleted_at=timezone.now())
            users = [two_campuses, inactive, removed, self.user(OTHER_KEY), self.user()]

            loaded = approvers_for([user.pk for user in users], permission=KEY)

            self.assertEqual(set(loaded), {user.pk for user in users})
            for user in users:
                one = approver_for(user.pk, permission=KEY)
                self.assertEqual(loaded[user.pk].role_ids, one.role_ids)
                self.assertEqual(self.scopes(loaded[user.pk]), self.scopes(one))
        self.assertEqual(self.scopes(loaded[two_campuses.pk]), {"campus": set(campuses)})
        self.assertEqual(loaded[inactive.pk].approve_scopes, {})

    def scopes(self, approver) -> dict:
        return {scope: set(refs) for scope, refs in approver.approve_scopes.items()}

    def test_it_costs_two_queries_for_any_number_of_users(self) -> None:
        with tenant_context(self.tenant.id):
            ids = [self.user(KEY).pk for _ in range(3)]
            for count in (1, 3):
                with self.subTest(users=count), self.assertNumQueries(2):
                    approvers_for(ids[:count], permission=KEY)

    def test_a_grant_shows_in_the_next_read(self) -> None:
        with tenant_context(self.tenant.id):
            user = self.user()
            self.assertEqual(approvers_for([user.pk], permission=KEY)[user.pk].approve_scopes, {})
            grant(user, KEY)

            self.assertIn("all", approvers_for([user.pk], permission=KEY)[user.pk].approve_scopes)
