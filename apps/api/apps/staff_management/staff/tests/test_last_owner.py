"""`:exit` and `DELETE` never leave a school without an active, school-wide owner."""

from __future__ import annotations

import datetime

from django.test import TransactionTestCase
from rest_framework import status
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken
from rest_framework_simplejwt.tokens import RefreshToken

from apps.school_organization.tests.factories import (
    CampusFactory,
    TenantFactory,
    UserFactory,
    grant_default_role,
)
from apps.staff_management.models import EmploymentStatus, Staff
from apps.staff_management.staff.services.exit import exit_staff
from apps.staff_management.tests.base import StaffManagementAPITestCase
from apps.staff_management.tests.factories import StaffFactory
from apps.student_management.tests.factories import GuardianFactory
from core.rbac.models import RecordScope, User, UserRole
from core.rbac.role_assignments import LastSchoolOwner
from core.rbac.roles import SCHOOL_OWNER
from core.tenancy.context import tenant_atomic, tenant_context
from core.tenancy.tests.concurrency import RaceMixin

EXIT = {"exit_date": "2026-06-01", "exit_reason": "Resigned."}


class LastOwnerTests(StaffManagementAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow("staff.staff.delete", "staff.staff.view")

    def owner(self, **user_fields) -> tuple[Staff, User]:
        user = UserFactory(tenant=self.tenant, **user_fields)
        grant_default_role(user, SCHOOL_OWNER)
        with tenant_context(self.tenant.id):
            staff = StaffFactory(tenant=self.tenant, campus=self.campus, user_id=user.pk)
        return staff, user

    def campus_owner(self) -> Staff:
        staff, user = self.owner()
        UserRole.objects.filter(user=user).update(
            scope=RecordScope.CAMPUS, scope_ref=self.campus.pk
        )
        return staff

    def exit(self, staff: Staff):
        return self.client.post(f"/api/v1/staff/{staff.pk}:exit", EXIT, format="json")

    def delete(self, staff: Staff):
        return self.client.delete(f"/api/v1/staff/{staff.pk}")

    def assert_both_refused(self, staff: Staff, user: User) -> None:
        """409 from each, with the staff record, the login, its role and its session as before."""
        jti = RefreshToken.for_user(user)["jti"]
        for leave in (self.exit, self.delete):
            with self.subTest(leave=leave.__name__):
                response = leave(staff)

                self.assertEqual(response.status_code, status.HTTP_409_CONFLICT, response.content)
                self.assertEqual(response.json()["error"]["code"], "last_school_owner")
                with tenant_context(self.tenant.id):
                    staff.refresh_from_db()
                self.assertEqual(staff.employment_status, EmploymentStatus.ACTIVE)
                self.assertIsNone(staff.deleted_at)
                self.assertEqual(staff.user_id, user.pk)
                user.refresh_from_db()
                self.assertTrue(user.is_active)
                self.assertTrue(UserRole.objects.filter(user=user).exists())
                self.assertFalse(BlacklistedToken.objects.filter(token__jti=jti).exists())

    def test_the_only_owner_cannot_be_exited_or_deleted(self) -> None:
        """Nor when the others are invited only, hold one campus, or belong to another school."""
        staff, user = self.owner()
        self.owner(is_active=False)
        self.campus_owner()
        grant_default_role(UserFactory(), SCHOOL_OWNER)

        self.assert_both_refused(staff, user)

    def test_the_only_owner_who_is_also_a_parent_cannot_be_exited_or_deleted(self) -> None:
        staff, user = self.owner()
        with tenant_context(self.tenant.id):
            GuardianFactory(tenant=self.tenant, user_id=user.pk)

        self.assert_both_refused(staff, user)

    def test_an_owner_can_leave_while_another_remains(self) -> None:
        self.owner()
        exited, exited_user = self.owner()
        deleted, deleted_user = self.owner()

        self.assertEqual(self.exit(exited).status_code, status.HTTP_200_OK)
        self.assertEqual(self.delete(deleted).status_code, status.HTTP_204_NO_CONTENT)

        for user in (exited_user, deleted_user):
            user.refresh_from_db()
            self.assertFalse(user.is_active)
            self.assertFalse(UserRole.objects.filter(user=user).exists())

    def test_leaving_is_free_for_someone_who_is_not_the_schools_owner(self) -> None:
        """An owner of one campus, or one who never signed in: the school loses nobody."""
        invited, _ = self.owner(is_active=False)

        self.assertEqual(self.exit(self.campus_owner()).status_code, status.HTTP_200_OK)
        self.assertEqual(self.exit(invited).status_code, status.HTTP_200_OK)


class ConcurrentOwnerExitTests(RaceMixin, TransactionTestCase):
    """Different staff rows, so only the lock on the owner assignments makes them take turns."""

    def test_two_owners_exited_at_once_leave_one(self) -> None:
        self.tenant = TenantFactory()
        with tenant_atomic(self.tenant.id):
            campus = CampusFactory(tenant=self.tenant)
            leaving, staying = [UserFactory(tenant=self.tenant) for _ in range(2)]
            for user in (leaving, staying):
                grant_default_role(user, SCHOOL_OWNER)
                StaffFactory(tenant=self.tenant, campus=campus, user_id=user.pk)

        def exit_of(user: User) -> Staff:
            return exit_staff(
                staff=Staff.objects.get(user_id=user.pk),
                exit_date=datetime.date(2026, 6, 1),
                exit_reason="Resigned.",
                actor_id=user.pk,
            )

        refusal = self.race(lambda: exit_of(leaving), lambda: exit_of(staying))

        self.assertIsInstance(refusal, LastSchoolOwner)
        self.assertEqual(
            list(UserRole.objects.filter(user__in=(leaving, staying)).values_list("user_id")),
            [(staying.pk,)],
        )
        staying.refresh_from_db()
        self.assertTrue(staying.is_active)
