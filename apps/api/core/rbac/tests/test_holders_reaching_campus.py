"""`scope_reaches_campus` and `holders_reaching_campus`: whose scope covers a campus."""

from __future__ import annotations

import uuid

from django.test import SimpleTestCase, TestCase

from apps.school_organization.tests.factories import (
    CampusFactory,
    TenantFactory,
    UserFactory,
    grant,
)
from core.rbac.cache import evict_rbac_caches
from core.rbac.models import RecordScope, User, UserRole
from core.rbac.permissions import holders_reaching_campus, scope_reaches_campus
from core.rbac.tests.test_holders_of_permission import role_holding
from core.tenancy.context import tenant_context

KEY = "attendance.leave-request.approve"
OTHER_KEY = "attendance.leave-request.view"


class ScopeReachesCampusTests(SimpleTestCase):
    def test_which_scopes_reach_which_campus(self) -> None:
        campus_a, campus_b = uuid.uuid4(), uuid.uuid4()
        on_a = {RecordScope.CAMPUS.value: [campus_a]}
        cases = (
            ("all reaches a campus", {RecordScope.ALL.value: [None]}, campus_a, True),
            ("all reaches a row with no campus", {RecordScope.ALL.value: [None]}, None, True),
            ("campus A reaches A", on_a, campus_a, True),
            ("campus A does not reach B", on_a, campus_b, False),
            ("campus A does not reach a row with no campus", on_a, None, False),
            (
                "a campus grant with no campus reaches nothing",
                {RecordScope.CAMPUS.value: [None]},
                None,
                False,
            ),
            ("own does not reach a campus", {RecordScope.OWN.value: [None]}, campus_a, False),
            ("no scope reaches nothing", {}, campus_a, False),
        )
        for name, scopes, campus_id, expected in cases:
            with self.subTest(name):
                self.assertIs(scope_reaches_campus(scopes, campus_id), expected)


class HoldersReachingCampusTests(TestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        with tenant_context(self.tenant.id):
            self.campus_a = CampusFactory(tenant=self.tenant)
            self.campus_b = CampusFactory(tenant=self.tenant)

    def holder(self, *, campus=None, tenant=None) -> User:
        """A user holding KEY on ``campus``, or on the whole school."""
        user = UserFactory(tenant=tenant or self.tenant)
        if campus is None:
            grant(user, KEY)
        else:
            grant(user, KEY, scope=RecordScope.CAMPUS, scope_ref=campus.pk)
        return user

    def reaching(self, campus) -> list[uuid.UUID]:
        return holders_reaching_campus(
            KEY, tenant_id=self.tenant.id, campus_id=campus.pk if campus else None
        )

    def test_campus_a_holder_is_not_returned_for_campus_b(self) -> None:
        on_a = self.holder(campus=self.campus_a)
        on_b = self.holder(campus=self.campus_b)

        self.assertEqual(self.reaching(self.campus_a), [on_a.pk])
        self.assertEqual(self.reaching(self.campus_b), [on_b.pk])

    def test_only_a_whole_school_holder_reaches_a_row_with_no_campus(self) -> None:
        whole_school = self.holder()
        self.holder(campus=self.campus_a)

        self.assertEqual(self.reaching(None), [whole_school.pk])

    def test_another_keys_whole_school_grant_does_not_widen_this_one(self) -> None:
        on_a = self.holder(campus=self.campus_a)
        grant(on_a, OTHER_KEY)

        self.assertEqual(self.reaching(self.campus_b), [])
        self.assertEqual(self.reaching(self.campus_a), [on_a.pk])

    def test_a_user_reaching_it_through_two_roles_is_returned_once(self) -> None:
        user = self.holder(campus=self.campus_a)
        grant(user, KEY)

        self.assertEqual(self.reaching(self.campus_a), [user.pk])

    def test_a_holder_in_another_school_is_not_returned(self) -> None:
        mine = self.holder()
        self.holder(tenant=TenantFactory())

        self.assertEqual(self.reaching(self.campus_a), [mine.pk])

    def test_no_tenant_returns_nobody_not_platform_users(self) -> None:
        # A platform user may hold only a platform role (rbac/0003 trigger).
        platform_user = UserFactory(tenant=None, is_platform=True)
        role = role_holding(KEY, name="Platform", is_platform=True)
        UserRole.objects.create(user=platform_user, role=role, tenant=None)
        evict_rbac_caches([platform_user.pk])

        self.assertEqual(holders_reaching_campus(KEY, tenant_id=None, campus_id=None), [])

    def test_the_query_count_does_not_grow_with_the_holders(self) -> None:
        for expected in (1, 4):
            while len(self.reaching(self.campus_a)) < expected:
                self.holder(campus=self.campus_a)
            with self.subTest(holders=expected), self.assertNumQueries(1):
                self.assertEqual(len(self.reaching(self.campus_a)), expected)

    def test_named_roles_count_only_their_own_assignments(self) -> None:
        with_role = UserFactory(tenant=self.tenant)
        role = grant(with_role, KEY, scope=RecordScope.CAMPUS, scope_ref=self.campus_a.pk)
        without = self.holder(campus=self.campus_a)
        # The named role on campus B, and another role with the key on campus A.
        split = self.holder(campus=self.campus_a)
        UserRole.objects.create(
            user=split,
            role=role,
            tenant=self.tenant,
            scope=RecordScope.CAMPUS,
            scope_ref=self.campus_b.pk,
        )
        evict_rbac_caches([split.pk])

        def reaching(campus, role_ids) -> set[uuid.UUID]:
            return set(
                holders_reaching_campus(
                    KEY, tenant_id=self.tenant.id, campus_id=campus.pk, role_ids=role_ids
                )
            )

        self.assertEqual(reaching(self.campus_a, [role.pk]), {with_role.pk})
        self.assertEqual(reaching(self.campus_b, [role.pk]), {split.pk})
        self.assertEqual(reaching(self.campus_a, None), {with_role.pk, without.pk, split.pk})
        self.assertEqual(reaching(self.campus_a, []), set())

    def test_a_named_role_without_the_key_brings_nobody(self) -> None:
        user = self.holder(campus=self.campus_a)
        keyless = grant(user, OTHER_KEY)

        named = holders_reaching_campus(
            KEY, tenant_id=self.tenant.id, campus_id=self.campus_a.pk, role_ids=[keyless.pk]
        )

        self.assertEqual(named, [])
        self.assertEqual(self.reaching(self.campus_a), [user.pk])

    def test_naming_roles_is_still_one_query(self) -> None:
        users = [UserFactory(tenant=self.tenant) for _ in range(3)]
        roles = [grant(user, KEY).pk for user in users]

        with self.assertNumQueries(1):
            named = holders_reaching_campus(
                KEY, tenant_id=self.tenant.id, campus_id=self.campus_a.pk, role_ids=roles
            )

        self.assertEqual(set(named), {user.pk for user in users})
