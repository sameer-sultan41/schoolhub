"""`/staff-assignable-roles` and `/staff/{id}/roles` (ADR-0061)."""

from __future__ import annotations

import uuid

from django.db import connection
from django.test.utils import CaptureQueriesContext
from rest_framework import status

from apps.school_organization.tests.factories import (
    CampusFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    grant,
    grant_default_role,
)
from apps.staff_management.models import EmploymentStatus, Staff
from apps.staff_management.tests.base import StaffManagementAPITestCase
from apps.staff_management.tests.factories import StaffFactory, give_shared
from apps.student_management.tests.factories import GuardianFactory
from core.audit.models import AuditLog
from core.rbac.models import RecordScope, Role, User, UserRole
from core.rbac.permissions import scope_grants
from core.rbac.registry import registry
from core.rbac.role_assignments import DELEGATED_ROLES, DELEGATING_ROLES
from core.rbac.roles import PLATFORM_SUPER_ADMIN, SCHOOL_OWNER
from core.rbac.seeding import ensure_school_owner_role
from core.tenancy.context import tenant_context

MANAGE = ("staff.staff.update", "staff.staff.view")
OTHER_KEY = "exams.exam.view"


class StaffRolesTestCase(StaffManagementAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.north = CampusFactory(tenant=self.tenant, name="North")
        self.staff, self.member = self.staff_with_account()

    def staff_with_account(self, **user_fields) -> tuple[Staff, User]:
        user = UserFactory(tenant=self.tenant, **user_fields)
        with tenant_context(self.tenant.id):
            staff = StaffFactory(tenant=self.tenant, campus=self.campus, user_id=user.pk)
        return staff, user

    def role(self, *keys: str, **fields) -> Role:
        """A role of this school holding ``keys``, held by an unrelated person."""
        role = grant(UserFactory(tenant=self.tenant), *keys)
        Role.objects.filter(pk=role.pk).update(**fields)
        role.refresh_from_db()
        return role

    def owner(self, **user_fields) -> tuple[Staff, UserRole]:
        staff, user = self.staff_with_account(**user_fields)
        role = grant_default_role(user, SCHOOL_OWNER)
        return staff, UserRole.objects.get(user=user, role=role)

    def url(self, staff: Staff, assignment: UserRole | None = None) -> str:
        base = f"/api/v1/staff/{staff.pk}/roles"
        return f"{base}/{assignment.pk}" if assignment else base

    def give(self, role: Role, scope: str = RecordScope.ALL, *, staff=None, **extra):
        return self.client.post(
            self.url(staff or self.staff),
            {"role_id": str(role.pk), "scope": scope, **extra},
            format="json",
        )

    def held(self, user: User) -> list[tuple[uuid.UUID, str, uuid.UUID | None]]:
        rows = UserRole.objects.filter(user=user).order_by("created_at")
        return list(rows.values_list("role_id", "scope", "scope_ref"))

    def assert_refused(self, response, status_code: int, code: str) -> None:
        self.assertEqual(response.status_code, status_code, response.json())
        self.assertEqual(response.json()["error"]["code"], code)


class AssignableRoleTests(StaffRolesTestCase):
    URL = "/api/v1/staff-assignable-roles?page_size=100"

    def rows(self) -> dict[str, dict]:
        response = self.client.get(self.URL)
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        return {row["id"]: row for row in response.json()["data"]}

    def test_lists_this_schools_and_shared_staff_roles_only(self) -> None:
        self.allow(*MANAGE)
        mine = self.role()
        shared = Role.objects.create(tenant=None, slug="test-shared", name="Shared")
        hidden = [
            self.role(is_restricted_principal=True),
            Role.objects.create(
                tenant=None, slug="test-platform", name="Platform", is_platform=True
            ),
            Role.objects.create(tenant=TenantFactory(), slug="test-foreign", name="Foreign"),
        ]
        deleted = self.role()
        deleted.deleted_at = deleted.created_at
        deleted.save()

        rows = self.rows()

        self.assertLessEqual({str(mine.pk), str(shared.pk)}, rows.keys())
        self.assertTrue(rows.keys().isdisjoint({str(r.pk) for r in [*hidden, deleted]}))
        slugs = {row["slug"] for row in rows.values()}
        self.assertTrue(slugs.isdisjoint({"student", "guardian", PLATFORM_SUPER_ADMIN}))

    def test_who_may_give_the_teacher_roles(self) -> None:
        """An owner holds their keys; the office is trusted with these two roles only."""
        ensure_school_owner_role()
        shared = {
            slug: str(Role.objects.get(slug=slug, tenant=None).pk)
            for slug in ("teacher", "class_teacher", "principal", "accountant")
        }
        teachers = {"teacher", "class_teacher"}
        for slug, expected in {
            SCHOOL_OWNER: set(shared),
            "school_admin": teachers,
            "hr_staff": teachers,
        }.items():
            with self.subTest(slug=slug):
                user = UserFactory(tenant=self.tenant)
                give_shared(user, slug)
                authenticate(self.client, user)
                rows = self.rows()
                self.assertEqual(
                    {name for name, pk in shared.items() if rows[pk]["grantable_scopes"]}, expected
                )

    def test_the_office_may_give_a_teacher_role_as_far_as_it_reaches(self) -> None:
        teacher = str(Role.objects.get(slug="teacher", tenant=None).pk)
        for scope, ref, expected in [
            ("all", None, ["all", "campus", "assigned"]),
            ("campus", self.campus.pk, ["campus"]),
            ("assigned", None, []),
        ]:
            with self.subTest(scope=scope):
                user = UserFactory(tenant=self.tenant)
                give_shared(user, "hr_staff", scope=scope, scope_ref=ref)
                grant(user, *MANAGE)
                authenticate(self.client, user)
                self.assertEqual(self.rows()[teacher]["grantable_scopes"], expected)

    def test_says_which_scopes_the_caller_may_give_each_role_at(self) -> None:
        grant(self.user, *MANAGE)
        grant(self.user, OTHER_KEY, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        within = self.role("staff.staff.view")
        campus_only = self.role("staff.staff.view", OTHER_KEY)
        beyond = self.role("fees.invoice.create")

        rows = self.rows()

        self.assertEqual(rows[str(within.pk)]["grantable_scopes"], ["all", "campus", "assigned"])
        self.assertEqual(rows[str(campus_only.pk)]["grantable_scopes"], ["campus"])
        self.assertEqual(rows[str(beyond.pk)]["grantable_scopes"], [])

    def test_the_query_count_does_not_grow_with_the_roles(self) -> None:
        self.allow(*MANAGE)
        self.rows()  # fill the caches first
        with CaptureQueriesContext(connection) as before:
            self.rows()
        for _ in range(3):
            self.role("staff.staff.view", OTHER_KEY)

        with self.assertNumQueries(len(before)):
            self.rows()

    def test_needs_the_staff_update_key(self) -> None:
        self.allow("staff.staff.view")
        self.assertEqual(self.client.get(self.URL).status_code, status.HTTP_403_FORBIDDEN)


class GiveRoleTests(StaffRolesTestCase):
    def test_gives_a_role_at_each_scope(self) -> None:
        self.allow(*MANAGE)
        role = self.role("staff.staff.view")
        north = {"campus_id": str(self.north.pk)}

        whole = self.give(role)
        campus = self.give(role, RecordScope.CAMPUS, **north)
        assigned = self.give(role, RecordScope.ASSIGNED)

        for response in (whole, campus, assigned):
            self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        self.assertEqual(
            self.held(self.member),
            [
                (role.pk, "all", None),
                (role.pk, "campus", self.north.pk),
                (role.pk, "assigned", None),
            ],
        )
        shown = campus.json()["data"]
        self.assertEqual(
            (shown["role_id"], shown["scope"], shown["campus_id"], shown["campus_name"]),
            (str(role.pk), "campus", str(self.north.pk), "North"),
        )

    def test_a_pending_account_can_be_given_a_role(self) -> None:
        """The way out for someone invited before there was a role picker."""
        self.allow(*MANAGE)
        staff, user = self.staff_with_account(is_active=False)
        role = self.role("staff.staff.view")

        response = self.give(role, staff=staff)

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        self.assertEqual(self.held(user), [(role.pk, "all", None)])

    def test_the_scope_must_be_named_and_match_its_campus(self) -> None:
        self.allow(*MANAGE)
        role = self.role("staff.staff.view")
        with tenant_context(self.tenant.id):
            closed = CampusFactory(tenant=self.tenant)
            closed.deleted_at = closed.created_at
            closed.save()
        north = str(self.north.pk)
        cases = [
            ("scope", {}),
            ("scope", {"scope": "own"}),
            ("campus_id", {"scope": "campus"}),
            ("campus_id", {"scope": "campus", "campus_id": str(closed.pk)}),
            ("campus_id", {"scope": "all", "campus_id": north}),
            ("campus_id", {"scope": "assigned", "campus_id": north}),
        ]
        for field, body in cases:
            with self.subTest(body=body):
                response = self.client.post(
                    self.url(self.staff), {"role_id": str(role.pk), **body}, format="json"
                )
                self.assert_refused(response, 400, "validation_error")
                self.assertEqual(response.json()["error"]["details"][0]["field"], field)
        self.assertEqual(self.held(self.member), [])

    def test_the_same_grant_twice_is_409(self) -> None:
        self.allow(*MANAGE)
        role = self.role("staff.staff.view")
        self.give(role)

        self.assert_refused(self.give(role), 409, "role_already_assigned")
        self.assertEqual(self.held(self.member), [(role.pk, "all", None)])

    def test_a_role_with_a_key_the_caller_lacks_is_403(self) -> None:
        grant_default_role(self.user, "hr_staff")
        wider = self.role(OTHER_KEY)

        self.assert_refused(self.give(wider), 403, "permission_denied")
        self.assertEqual(self.held(self.member), [])

    def test_a_campus_holder_gives_a_role_at_their_campus_only(self) -> None:
        grant(self.user, *MANAGE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        role = self.role("staff.staff.view")

        self.assert_refused(self.give(role), 403, "permission_denied")
        self.assert_refused(self.give(role, RecordScope.ASSIGNED), 403, "permission_denied")
        north = self.give(role, RecordScope.CAMPUS, campus_id=str(self.north.pk))
        self.assert_refused(north, 403, "permission_denied")
        own_campus = self.give(role, RecordScope.CAMPUS, campus_id=str(self.campus.pk))

        self.assertEqual(own_campus.status_code, status.HTTP_201_CREATED, own_campus.json())
        self.assertEqual(self.held(self.member), [(role.pk, "campus", self.campus.pk)])

    def test_portal_platform_deleted_and_foreign_roles_are_never_given(self) -> None:
        self.allow(*MANAGE)
        deleted = self.role()
        deleted.deleted_at = deleted.created_at
        deleted.save()
        platform = Role.objects.create(
            tenant=None, slug="test-platform", name="Platform", is_platform=True
        )
        foreign = Role.objects.create(tenant=TenantFactory(), slug="test-foreign", name="Foreign")

        portal = self.give(self.role(is_restricted_principal=True))
        self.assert_refused(portal, 403, "permission_denied")
        for role in (deleted, platform, foreign):
            with self.subTest(role=role.slug):
                self.assert_refused(self.give(role), 422, "domain_rule_violation")
        self.assertEqual(self.held(self.member), [])

    def test_staff_without_a_usable_account_are_refused(self) -> None:
        self.allow(*MANAGE)
        role = self.role("staff.staff.view")
        with tenant_context(self.tenant.id):
            no_account = StaffFactory(tenant=self.tenant, campus=self.campus)
        exited, _ = self.staff_with_account()
        parent_staff, parent = self.staff_with_account()
        with tenant_context(self.tenant.id):
            Staff.objects.filter(pk=exited.pk).update(employment_status=EmploymentStatus.RETIRED)
            GuardianFactory(tenant=self.tenant, user_id=parent.pk)

        self.assert_refused(self.give(role, staff=no_account), 422, "domain_rule_violation")
        self.assert_refused(self.give(role, staff=exited), 409, "conflict")
        self.assert_refused(self.give(role, staff=parent_staff), 409, "email_in_use")
        self.assertEqual(self.held(parent), [])

    def test_a_new_role_works_on_the_next_request(self) -> None:
        """Nothing may keep serving the permissions cached before the change."""
        self.allow(*MANAGE)
        role = self.role(OTHER_KEY)
        grant(self.user, OTHER_KEY)
        self.assertNotIn(OTHER_KEY, scope_grants(self.member))

        self.give(role, RecordScope.ASSIGNED)
        self.assertEqual(scope_grants(self.member)[OTHER_KEY], {"assigned": (None,)})

        assignment = UserRole.objects.get(user=self.member)
        self.client.patch(self.url(self.staff, assignment), {"scope": "all"}, format="json")
        self.assertEqual(scope_grants(self.member)[OTHER_KEY], {"all": (None,)})

        self.client.delete(self.url(self.staff, assignment))
        self.assertNotIn(OTHER_KEY, scope_grants(self.member))


class ReadRolesTests(StaffRolesTestCase):
    def test_lists_live_staff_roles(self) -> None:
        self.allow(*MANAGE)
        kept = grant(self.member, scope=RecordScope.CAMPUS, scope_ref=self.north.pk)
        gone = grant(self.member)
        UserRole.objects.filter(role=gone).update(deleted_at=gone.created_at)

        rows = self.client.get(self.url(self.staff)).json()["data"]

        self.assertEqual(
            [(row["role_id"], row["campus_name"]) for row in rows], [(str(kept.pk), "North")]
        )

    def test_says_which_assignments_the_caller_may_change(self) -> None:
        """By where each is held: a role they could give at their campus may be held elsewhere."""
        here = {"scope": RecordScope.CAMPUS, "scope_ref": self.campus.pk}
        grant(self.user, *MANAGE, **here)
        grant(self.member, "staff.staff.view", **here)
        grant(self.member, "staff.staff.view", scope=RecordScope.CAMPUS, scope_ref=self.north.pk)
        grant(self.member, "staff.staff.view")
        grant(self.member, OTHER_KEY, **here)

        rows = self.client.get(self.url(self.staff)).json()["data"]

        self.assertEqual([row["can_manage"] for row in rows], [True, False, False, False])

    def test_the_query_count_does_not_grow_with_the_roles_held(self) -> None:
        self.allow(*MANAGE)
        grant(self.member, "staff.staff.view")
        self.client.get(self.url(self.staff))  # fill the caches first
        with CaptureQueriesContext(connection) as before:
            self.client.get(self.url(self.staff))
        for _ in range(3):
            grant(self.member, "staff.staff.view", OTHER_KEY)

        with self.assertNumQueries(len(before)):
            self.client.get(self.url(self.staff))

    def test_the_query_count_does_not_grow_with_the_teacher_roles_held(self) -> None:
        """Where the office role reaches is read once, not for each row."""
        give_shared(self.user, "hr_staff")
        authenticate(self.client, self.user)
        give_shared(self.member, "teacher")
        self.client.get(self.url(self.staff))  # fill the caches first
        with CaptureQueriesContext(connection) as before:
            self.client.get(self.url(self.staff))
        for campus in (self.campus, self.north):
            give_shared(self.member, "teacher", scope="campus", scope_ref=campus.pk)

        with self.assertNumQueries(len(before)):
            rows = self.client.get(self.url(self.staff)).json()["data"]
        self.assertEqual([row["can_manage"] for row in rows], [True, True, True])

    def test_no_account_is_an_empty_list(self) -> None:
        self.allow(*MANAGE)
        with tenant_context(self.tenant.id):
            staff = StaffFactory(tenant=self.tenant, campus=self.campus)

        response = self.client.get(self.url(staff))

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(response.json()["data"], [])

    def test_every_route_needs_the_staff_update_key(self) -> None:
        self.allow("staff.staff.view")
        role = grant(self.member)
        assignment = UserRole.objects.get(user=self.member)
        body = {"role_id": str(role.pk), "scope": "all"}
        one = self.url(self.staff, assignment)
        for method, url in [
            ("get", self.url(self.staff)),
            ("post", self.url(self.staff)),
            ("patch", one),
            ("delete", one),
        ]:
            with self.subTest(method=method):
                response = getattr(self.client, method)(url, body, format="json")
                self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_a_campus_holder_reaches_their_campus_staff_only(self) -> None:
        """Every route, as a campus-scoped holder: the role tables have no campus of their own."""
        grant(self.user, *MANAGE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        here = {"scope": RecordScope.CAMPUS, "scope_ref": self.campus.pk}
        role = grant(self.member, "staff.staff.view", **here)
        assignment = UserRole.objects.get(user=self.member)
        away_user = UserFactory(tenant=self.tenant)
        with tenant_context(self.tenant.id):
            away = StaffFactory(tenant=self.tenant, campus=self.north, user_id=away_user.pk)
        grant(away_user, **here)
        theirs = UserRole.objects.get(user=away_user)
        body = {"role_id": str(role.pk), "scope": "campus", "campus_id": str(self.campus.pk)}

        roles = self.client.get("/api/v1/staff-assignable-roles")
        self.assertEqual(roles.status_code, status.HTTP_200_OK, roles.json())
        for staff, row, expected in [
            (away, theirs, {"get": 404, "post": 404, "patch": 404, "delete": 404}),
            (self.staff, assignment, {"get": 200, "post": 409, "patch": 200, "delete": 204}),
        ]:
            for method, code in expected.items():
                with self.subTest(staff=staff.pk, method=method):
                    url = self.url(staff, row if method in ("patch", "delete") else None)
                    response = getattr(self.client, method)(url, body, format="json")
                    self.assertEqual(response.status_code, code)
        self.assertTrue(UserRole.objects.filter(pk=theirs.pk).exists())

    def test_the_own_row_rule_does_not_open_ones_own_roles(self) -> None:
        """Someone managing the North campus does not manage their own row on another."""
        grant(self.user, *MANAGE, scope=RecordScope.CAMPUS, scope_ref=self.north.pk)
        with tenant_context(self.tenant.id):
            mine = StaffFactory(tenant=self.tenant, campus=self.campus, user_id=self.user.pk)

        self.assertEqual(self.client.get(self.url(mine)).status_code, status.HTTP_404_NOT_FOUND)


class ChangeAndRemoveRoleTests(StaffRolesTestCase):
    def assignment(self, *keys: str, **scope) -> UserRole:
        role = grant(self.member, *keys, **scope)
        return UserRole.objects.get(user=self.member, role=role)

    def change_scope(self, staff: Staff, assignment: UserRole, scope: str, **extra):
        return self.client.patch(
            self.url(staff, assignment), {"scope": scope, **extra}, format="json"
        )

    def test_changes_the_scope_and_keeps_the_role(self) -> None:
        self.allow(*MANAGE)
        assignment = self.assignment("staff.staff.view")

        response = self.change_scope(self.staff, assignment, "campus", campus_id=str(self.north.pk))

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(self.held(self.member), [(assignment.role_id, "campus", self.north.pk)])

    def test_a_change_onto_another_grant_of_the_role_is_409(self) -> None:
        self.allow(*MANAGE)
        whole = self.assignment("staff.staff.view")
        assigned = UserRole.objects.create(
            user=self.member, role=whole.role, tenant=self.tenant, scope=RecordScope.ASSIGNED
        )

        response = self.change_scope(self.staff, assigned, "all")

        self.assert_refused(response, 409, "role_already_assigned")

    def test_a_role_beyond_the_caller_cannot_be_changed_or_removed(self) -> None:
        """Otherwise HR staff could strip a principal or an owner."""
        grant_default_role(self.user, "hr_staff")
        assignment = self.assignment(OTHER_KEY)

        self.assert_refused(
            self.change_scope(self.staff, assignment, "assigned"), 403, "permission_denied"
        )
        removed = self.client.delete(self.url(self.staff, assignment))
        self.assert_refused(removed, 403, "permission_denied")
        self.assertEqual(self.held(self.member), [(assignment.role_id, "all", None)])

    def test_a_campus_holder_cannot_narrow_a_school_wide_role(self) -> None:
        grant(self.user, *MANAGE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        assignment = self.assignment("staff.staff.view")

        response = self.change_scope(
            self.staff, assignment, "campus", campus_id=str(self.campus.pk)
        )

        self.assert_refused(response, 403, "permission_denied")

    def test_a_change_cannot_widen_past_the_caller(self) -> None:
        here = {"scope": RecordScope.CAMPUS, "scope_ref": self.campus.pk}
        grant(self.user, *MANAGE, **here)
        assignment = self.assignment("staff.staff.view", **here)

        self.assert_refused(
            self.change_scope(self.staff, assignment, "all"), 403, "permission_denied"
        )

    def test_another_staff_members_assignment_is_404(self) -> None:
        self.allow(*MANAGE)
        assignment = self.assignment()
        other, _ = self.staff_with_account()

        self.assertEqual(self.change_scope(other, assignment, "assigned").status_code, 404)
        self.assertEqual(self.client.delete(self.url(other, assignment)).status_code, 404)
        self.assertTrue(UserRole.objects.filter(pk=assignment.pk).exists())

    def test_nobody_removes_their_own_last_role(self) -> None:
        role = grant(self.user, *MANAGE)
        with tenant_context(self.tenant.id):
            mine = StaffFactory(tenant=self.tenant, campus=self.campus, user_id=self.user.pk)
        last = UserRole.objects.get(user=self.user, role=role)

        self.assert_refused(self.client.delete(self.url(mine, last)), 409, "own_last_role")

        extra = grant(self.user)
        second = UserRole.objects.get(user=self.user, role=extra)
        self.assertEqual(self.client.delete(self.url(mine, second)).status_code, 204)

    def test_someone_elses_last_role_can_be_removed(self) -> None:
        self.allow(*MANAGE)
        assignment = self.assignment()

        response = self.client.delete(self.url(self.staff, assignment))

        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        self.assertEqual(self.held(self.member), [])

    def test_the_last_active_owner_keeps_the_role_school_wide(self) -> None:
        """Another school's owner, and this school's inactive or campus-only one, don't count."""
        staff, owner = self.owner()
        grant_default_role(UserFactory(), SCHOOL_OWNER)
        self.owner(is_active=False)
        _, campus_owner = self.owner()
        UserRole.objects.filter(pk=campus_owner.pk).update(
            scope=RecordScope.CAMPUS, scope_ref=self.campus.pk
        )
        # Every key an owner holds, without being one.
        grant(self.user, *{*owner.role.permissions.values_list("key", flat=True), *MANAGE})

        self.assert_refused(self.client.delete(self.url(staff, owner)), 409, "last_school_owner")
        self.assert_refused(self.change_scope(staff, owner, "assigned"), 409, "last_school_owner")
        self.assertEqual(self.held(owner.user), [(owner.role_id, "all", None)])

        self.owner()
        self.assertEqual(self.client.delete(self.url(staff, owner)).status_code, 204)

    def test_every_change_is_audited(self) -> None:
        self.allow(*MANAGE)
        role = self.role("staff.staff.view")
        self.give(role)
        assignment = UserRole.objects.get(user=self.member)
        self.change_scope(self.staff, assignment, "assigned")
        self.change_scope(self.staff, assignment, "assigned")  # no change, no row
        self.client.delete(self.url(self.staff, assignment))

        rows = AuditLog.objects.filter(resource_id=assignment.pk).order_by("created_at")

        def scopes(row: AuditLog) -> tuple[str | None, str | None]:
            return tuple(state and state["scope"] for state in (row.before, row.after))

        self.assertEqual(
            [(row.action, *scopes(row)) for row in rows],
            [("create", None, "all"), ("update", "all", "assigned"), ("delete", "assigned", None)],
        )
        self.assertEqual({row.actor_id for row in rows}, {self.user.pk})
        self.assertEqual(rows[0].after["role"], role.slug)
        self.assertEqual(rows[0].after["user_id"], str(self.member.pk))
        self.assertEqual(
            set(
                AuditLog.objects.filter(
                    tenant=self.tenant, action__startswith="auth.role."
                ).values_list("action", flat=True)
            ),
            {"auth.role.assigned", "auth.role.scope_changed", "auth.role.removed"},
        )


class DelegatedTeacherRoleTests(StaffRolesTestCase):
    """`school_admin` and `hr_staff` handle the teacher roles without holding their keys."""

    def office(self, slug: str = "hr_staff", **scope) -> User:
        user = UserFactory(tenant=self.tenant)
        give_shared(user, slug, **scope)
        authenticate(self.client, user)
        return user

    def shared(self, slug: str) -> Role:
        return Role.objects.get(slug=slug, tenant=None)

    def at(self, campus) -> dict:
        return {"scope": RecordScope.CAMPUS, "scope_ref": campus.pk}

    def test_gives_changes_and_removes_each(self) -> None:
        for office in DELEGATING_ROLES:
            for slug in DELEGATED_ROLES:
                with self.subTest(office=office, slug=slug):
                    self.office(office)
                    given = self.give(self.shared(slug))
                    self.assertEqual(given.status_code, 201, given.json())
                    self.assertIs(given.json()["data"]["can_manage"], True)
                    held = UserRole.objects.get(user=self.member)
                    url = self.url(self.staff, held)
                    changed = self.client.patch(url, {"scope": "assigned"}, format="json")
                    self.assertEqual(changed.status_code, 200, changed.json())
                    self.assertEqual(self.client.delete(url).status_code, 204)

    def test_every_other_role_they_lack_a_key_of_is_still_refused(self) -> None:
        self.office("school_admin")
        for slug in ("principal", SCHOOL_OWNER):
            with self.subTest(slug=slug):
                ensure_school_owner_role()
                self.assert_refused(self.give(self.shared(slug)), 403, "permission_denied")
                held = give_shared(self.member, slug)
                removal = self.client.delete(self.url(self.staff, held))
                self.assert_refused(removal, 403, "permission_denied")

    def test_not_for_oneself(self) -> None:
        user = self.office()
        with tenant_context(self.tenant.id):
            mine = StaffFactory(tenant=self.tenant, campus=self.campus, user_id=user.pk)

        self.assert_refused(self.give(self.shared("teacher"), staff=mine), 403, "permission_denied")
        held = give_shared(user, "teacher", **self.at(self.campus))
        widen = self.client.patch(self.url(mine, held), {"scope": "all"}, format="json")
        self.assert_refused(widen, 403, "permission_denied")
        # Held at `assigned`, which holding the keys at one campus doesn't cover.
        own = give_shared(user, "teacher", scope=RecordScope.ASSIGNED)
        rows = {row["id"]: row for row in self.client.get(self.url(mine)).json()["data"]}
        self.assertIs(rows[str(own.pk)]["can_manage"], False)
        self.assert_refused(self.client.delete(self.url(mine, own)), 403, "permission_denied")

    def test_a_campus_office_stays_at_its_campus(self) -> None:
        self.office(**self.at(self.campus))
        teacher = self.shared("teacher")

        here = self.give(teacher, "campus", campus_id=str(self.campus.pk))
        self.assertEqual(here.status_code, 201, here.json())
        for scope, extra in [
            ("all", {}),
            ("assigned", {}),
            ("campus", {"campus_id": str(self.north.pk)}),
        ]:
            with self.subTest(scope=scope, **extra):
                self.assert_refused(self.give(teacher, scope, **extra), 403, "permission_denied")
                held = UserRole.objects.get(user=self.member)
                change = {"scope": scope, **extra}
                self.assert_refused(
                    self.client.patch(self.url(self.staff, held), change, format="json"),
                    403,
                    "permission_denied",
                )

    def test_the_campus_is_the_delegating_roles_not_another_roles(self) -> None:
        user = self.office(**self.at(self.campus))
        grant(user, *MANAGE)  # reaches every campus, but is not the office role

        response = self.give(self.shared("teacher"), "campus", campus_id=str(self.north.pk))

        self.assert_refused(response, 403, "permission_denied")

    def test_an_office_role_at_assigned_delegates_nothing(self) -> None:
        user = self.office(scope=RecordScope.ASSIGNED)
        grant(user, *MANAGE)

        self.assert_refused(self.give(self.shared("teacher")), 403, "permission_denied")

    def test_a_schools_own_role_with_the_same_slug_is_not_matched(self) -> None:
        """Its keys are the school's choice: neither end of the rule may go by the slug."""
        own_teacher = self.role(OTHER_KEY, slug="teacher", is_default=True)
        self.office()
        self.assert_refused(self.give(own_teacher), 403, "permission_denied")

        own_office = self.role(*MANAGE, slug="hr_staff", is_default=True)
        user = UserFactory(tenant=self.tenant)
        UserRole.objects.create(user=user, role=own_office, tenant=self.tenant)
        authenticate(self.client, user)
        self.assert_refused(self.give(self.shared("teacher")), 403, "permission_denied")

    def test_a_removed_office_role_delegates_nothing(self) -> None:
        user = self.office()
        grant(user, *MANAGE)
        for row in UserRole.objects.filter(user=user, role__slug="hr_staff"):
            row.deleted_at = row.created_at
            row.save()

        self.assert_refused(self.give(self.shared("teacher")), 403, "permission_denied")

    def test_no_delegated_role_can_manage_staff(self) -> None:
        """Whoever held it could then give roles in turn."""
        for slug in DELEGATED_ROLES:
            keys = set(registry.keys_for_role(slug))
            self.assertTrue(keys)
            self.assertTrue(
                keys.isdisjoint(f"staff.staff.{verb}" for verb in ("create", "update", "delete"))
            )
