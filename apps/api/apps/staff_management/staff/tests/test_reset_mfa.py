"""`POST /staff/{id}:reset-mfa` and the detail's `can_reset_mfa` (ADR-0085)."""

from __future__ import annotations

import uuid

from django.core import mail
from django.core.cache import cache
from rest_framework import status
from rest_framework.test import APIClient
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken
from rest_framework_simplejwt.tokens import RefreshToken

from apps.school_organization.models import Campus
from apps.school_organization.tests.factories import (
    TEST_PASSWORD,
    CampusFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    grant,
)
from apps.staff_management.models import EmploymentStatus, Staff
from apps.staff_management.tests.base import StaffManagementAPITestCase
from apps.staff_management.tests.factories import StaffFactory, give_shared
from apps.student_management.tests.factories import GuardianFactory
from core.audit.models import AuditLog
from core.rbac.models import RecordScope, User
from core.rbac.roles import SCHOOL_OWNER
from core.rbac.seeding import ensure_school_owner_role
from core.tenancy.context import tenant_context


class ResetMfaTestCase(StaffManagementAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        cache.clear()
        ensure_school_owner_role()
        with tenant_context(self.tenant.id):
            self.north: Campus = CampusFactory.create(tenant=self.tenant, name="North")

    def member(
        self,
        slug: str = "teacher",
        *,
        campus: Campus | None = None,
        mfa_on: bool = True,
        role_campus: Campus | None = None,
    ) -> Staff:
        """A staff member with a login holding the shared role ``slug``, at ``role_campus`` only
        when given."""
        user: User = UserFactory.create(tenant=self.tenant, mfa_enabled=mfa_on)
        self.give_role(user, slug, role_campus)
        return self.staff_row(user_id=user.pk, campus=campus)

    def staff_row(self, *, user_id: uuid.UUID | None = None, campus: Campus | None = None) -> Staff:
        with tenant_context(self.tenant.id):
            staff: Staff = StaffFactory.create(
                tenant=self.tenant, campus=campus or self.campus, user_id=user_id
            )
        return staff

    def give_role(self, user: User, slug: str, campus: Campus | None) -> None:
        if campus is None:
            give_shared(user, slug)
        else:
            give_shared(user, slug, scope=RecordScope.CAMPUS, scope_ref=campus.pk)

    def make_exited(self, staff: Staff) -> None:
        with tenant_context(self.tenant.id):
            Staff.objects.filter(pk=staff.pk).update(employment_status=EmploymentStatus.RETIRED)

    def make_guardian(self, staff: Staff) -> None:
        with tenant_context(self.tenant.id):
            GuardianFactory.create(tenant=self.tenant, user_id=staff.user_id)

    def act_as(self, slug: str, *, role_campus: Campus | None = None) -> User:
        caller: User = UserFactory.create(tenant=self.tenant)
        self.give_role(caller, slug, role_campus)
        authenticate(self.client, caller)
        return caller

    def reset_mfa(self, staff: Staff):
        with self.captureOnCommitCallbacks(execute=True):
            return self.client.post(f"/api/v1/staff/{staff.pk}:reset-mfa")

    def can_reset(self, staff: Staff) -> bool:
        response = self.client.get(f"/api/v1/staff/{staff.pk}")
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.content)
        return response.json()["data"]["can_reset_mfa"]

    def has_mfa(self, staff: Staff) -> bool:
        return User.objects.get(pk=staff.user_id).mfa_enabled

    def assert_refused(self, response, status_code: int, code: str) -> None:
        self.assertEqual(response.status_code, status_code, response.content)
        self.assertEqual(response.json()["error"]["code"], code)


class ResetMfaTests(ResetMfaTestCase):
    def test_an_owner_resets_a_teacher(self) -> None:
        self.act_as(SCHOOL_OWNER)
        staff = self.member()
        teacher = User.objects.get(pk=staff.user_id)
        session = RefreshToken.for_user(teacher)

        response = self.reset_mfa(staff)

        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT, response.content)
        self.assertTrue(BlacklistedToken.objects.filter(token__jti=session["jti"]).exists())
        signed_in = APIClient().post(
            "/api/v1/auth/login",
            {"identifier": teacher.email, "password": TEST_PASSWORD},
            format="json",
        )
        self.assertIn("access_token", signed_in.json()["data"])
        [message] = mail.outbox
        self.assertEqual(message.to, [teacher.email])
        self.assertIn("was reset", message.subject)
        for action in ("reset_mfa", "auth.mfa.reset"):
            self.assertEqual(
                AuditLog.objects.filter(action=action, tenant=self.tenant).count(), 1, action
            )

    def test_hr_cannot_reset_an_owner(self) -> None:
        self.act_as("hr_staff")
        owner = self.member(SCHOOL_OWNER)

        self.assert_refused(self.reset_mfa(owner), 403, "permission_denied")
        self.assertTrue(self.has_mfa(owner))
        self.assertEqual(mail.outbox, [])

    def test_a_refusal_does_not_say_whether_an_owner_has_a_second_factor(self) -> None:
        self.act_as("hr_staff")
        owner = self.member(SCHOOL_OWNER, mfa_on=False)

        self.assert_refused(self.reset_mfa(owner), 403, "permission_denied")

    def test_not_ones_own(self) -> None:
        caller = self.act_as(SCHOOL_OWNER)
        User.objects.filter(pk=caller.pk).update(mfa_enabled=True)
        own = self.staff_row(user_id=caller.pk)

        self.assert_refused(self.reset_mfa(own), 409, "own_mfa_reset")
        self.assertTrue(self.has_mfa(own))

    def test_another_schools_staff_member_is_404(self) -> None:
        self.act_as(SCHOOL_OWNER)
        other = TenantFactory.create()
        user = UserFactory.create(tenant=other, mfa_enabled=True)
        with tenant_context(other.id):
            campus = CampusFactory.create(tenant=other)
            foreign = StaffFactory.create(tenant=other, campus=campus, user_id=user.pk)

        self.assert_refused(self.reset_mfa(foreign), 404, "not_found")
        self.assertTrue(self.has_mfa(foreign))

    def test_a_campus_scoped_caller_reaches_their_campus_only(self) -> None:
        self.act_as("hr_staff", role_campus=self.campus)
        near = self.member(role_campus=self.campus)
        far = self.member(campus=self.north, role_campus=self.north)

        self.assert_refused(self.reset_mfa(far), 404, "not_found")
        self.assertTrue(self.has_mfa(far))
        self.assertEqual(self.reset_mfa(near).status_code, status.HTTP_204_NO_CONTENT)

    def test_accounts_that_are_not_a_staff_login_are_refused(self) -> None:
        self.act_as(SCHOOL_OWNER)
        exited, parent = self.member(), self.member()
        no_account = self.staff_row()
        self.make_exited(exited)
        self.make_guardian(parent)

        self.assert_refused(self.reset_mfa(no_account), 422, "domain_rule_violation")
        self.assert_refused(self.reset_mfa(exited), 409, "conflict")
        self.assert_refused(self.reset_mfa(parent), 409, "email_in_use")
        self.assertTrue(self.has_mfa(parent))

    def test_a_factor_that_is_off_is_409(self) -> None:
        self.act_as(SCHOOL_OWNER)

        self.assert_refused(self.reset_mfa(self.member(mfa_on=False)), 409, "mfa_not_enabled")


class CanResetMfaTests(ResetMfaTestCase):
    def test_it_says_what_the_reset_would_answer(self) -> None:
        cases = [
            (SCHOOL_OWNER, "teacher", True, True),
            (SCHOOL_OWNER, SCHOOL_OWNER, True, True),
            (SCHOOL_OWNER, "teacher", False, False),
            ("hr_staff", "teacher", True, True),
            ("hr_staff", SCHOOL_OWNER, True, False),
        ]
        for caller, holder, mfa_on, expected in cases:
            with self.subTest(caller=caller, holder=holder, mfa_on=mfa_on):
                self.act_as(caller)
                staff = self.member(holder, mfa_on=mfa_on)

                self.assertIs(self.can_reset(staff), expected)
                answered = self.reset_mfa(staff).status_code == status.HTTP_204_NO_CONTENT
                self.assertIs(answered, expected)

    def test_it_agrees_on_logins_that_are_not_a_working_staff_login(self) -> None:
        self.act_as(SCHOOL_OWNER)
        for spoil, code in ((self.make_exited, "conflict"), (self.make_guardian, "email_in_use")):
            with self.subTest(code=code):
                staff = self.member()
                self.assertIs(self.can_reset(staff), True)
                spoil(staff)

                self.assertIs(self.can_reset(staff), False)
                self.assert_refused(self.reset_mfa(staff), 409, code)

    def test_a_caller_who_reads_further_than_they_manage_cannot(self) -> None:
        """Reads every campus, manages one. The person works at another, though their role is held
        at the caller's, so only the reach to the row refuses."""
        caller = self.act_as("hr_staff", role_campus=self.campus)
        grant(caller, "staff.staff.view")
        staff = self.member(campus=self.north, role_campus=self.campus)

        self.assertIs(self.can_reset(staff), False)
        self.assert_refused(self.reset_mfa(staff), 404, "not_found")
        self.assertTrue(self.has_mfa(staff))

    def test_a_reader_without_the_update_key_cannot(self) -> None:
        reader = UserFactory.create(tenant=self.tenant)
        grant(reader, "staff.staff.view")
        authenticate(self.client, reader)
        staff = self.member()

        self.assertIs(self.can_reset(staff), False)
        self.assert_refused(self.reset_mfa(staff), 403, "permission_denied")

    def test_ones_own_record_says_no(self) -> None:
        caller = self.act_as(SCHOOL_OWNER)
        User.objects.filter(pk=caller.pk).update(mfa_enabled=True)
        own = self.staff_row(user_id=caller.pk)

        self.assertIs(self.can_reset(own), False)

    def test_the_list_does_not_carry_it(self) -> None:
        self.act_as(SCHOOL_OWNER)
        self.member()

        [row] = self.client.get("/api/v1/staff").json()["data"]

        self.assertNotIn("can_reset_mfa", row)
        self.assertNotIn("mfa_enabled", row)
