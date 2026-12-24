"""The chain validator, the effective-chain fallback, and policy resolution."""

from __future__ import annotations

import datetime
import uuid

from django.test import SimpleTestCase
from rest_framework.exceptions import ValidationError

from apps.attendance.models import LeaveAppliesTo
from apps.hr_leave.leave_policies import services
from apps.hr_leave.leave_policies.chain import effective_chain, validate_chain
from apps.hr_leave.tests.base import HrAPITestCase
from apps.hr_leave.tests.factories import (
    LeavePolicyFactory,
    LeaveTypeFactory,
    StaffFactory,
    TenantFactory,
    configure_hr,
)
from apps.school_organization.tests.factories import DepartmentFactory
from core.api.exceptions import DomainRuleViolation
from core.rbac.models import Role
from core.tenancy.context import tenant_context

DAY = datetime.date(2026, 8, 10)


class ValidateChainTests(HrAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.role = Role.objects.create(tenant=self.tenant, slug="head", name="Head")

    def validate(self, raw):
        with tenant_context(self.tenant.id):
            return validate_chain(raw)

    def refuses(self, raw) -> None:
        with self.assertRaises(ValidationError):
            self.validate(raw)

    def test_validate_chain_rejects_reports_to_not_first(self) -> None:
        self.refuses([{"kind": "any"}, {"kind": "reports_to"}])

    def test_validate_chain_rejects_unknown_role_id(self) -> None:
        self.refuses([{"kind": "role", "role_id": str(uuid.uuid4())}])

    def test_validate_chain_rejects_a_role_of_another_school(self) -> None:
        other = Role.objects.create(tenant=TenantFactory(), slug="theirs", name="Theirs")

        self.refuses([{"kind": "role", "role_id": str(other.pk)}])

    def test_validate_chain_rejects_platform_portal_and_deleted_roles(self) -> None:
        from django.utils import timezone

        platform = Role.objects.create(tenant=None, slug="plat", name="Plat", is_platform=True)
        portal = Role.objects.create(
            tenant=self.tenant, slug="portal", name="Portal", is_restricted_principal=True
        )
        gone = Role.objects.create(
            tenant=self.tenant, slug="gone", name="Gone", deleted_at=timezone.now()
        )
        for role in (platform, portal, gone):
            with self.subTest(role=role.slug):
                self.refuses([{"kind": "role", "role_id": str(role.pk)}])

    def test_validate_chain_accepts_a_platform_default_role(self) -> None:
        shared = Role.objects.create(tenant=None, slug="shared-default", name="Shared")

        chain = self.validate([{"kind": "role", "role_id": str(shared.pk)}])

        self.assertEqual(chain, [{"kind": "role", "role_id": str(shared.pk)}])

    def test_validate_chain_bounds_and_shape(self) -> None:
        for raw in (
            [],
            [{"kind": "any"}] * 6,
            [{"kind": "bogus"}],
            [{"kind": "role"}],
            [{"kind": "any", "role_id": str(self.role.pk)}],
            [{"kind": "reports_to"}, {"kind": "reports_to"}],
            [{"kind": "any", "extra": 1}],
            ["any"],
            "any",
        ):
            with self.subTest(raw=raw):
                self.refuses(raw)

    def test_validate_chain_returns_normalised_steps(self) -> None:
        raw = [
            {"kind": "reports_to"},
            {"kind": "role", "role_id": self.role.pk},
            {"kind": "any"},
        ]

        self.assertEqual(
            self.validate(raw),
            [
                {"kind": "reports_to"},
                {"kind": "role", "role_id": str(self.role.pk)},
                {"kind": "any"},
            ],
        )

    def test_the_settings_route_uses_the_same_validator(self) -> None:
        self.allow("school.settings.update")

        response = self.client.patch(
            "/api/v1/hr-settings",
            {"default_leave_approval_chain": [{"kind": "any"}, {"kind": "reports_to"}]},
            format="json",
        )

        self.assertEqual(response.status_code, 400)


class EffectiveChainTests(HrAPITestCase):
    def policy(self, chain):
        with tenant_context(self.tenant.id):
            leave_type = LeaveTypeFactory(tenant=self.tenant)
            return LeavePolicyFactory(
                tenant=self.tenant, leave_type=leave_type, approval_chain=chain
            )

    def effective(self, policy):
        with tenant_context(self.tenant.id):
            return effective_chain(policy)

    def test_the_own_chain_of_a_policy_wins(self) -> None:
        configure_hr(self.tenant, default_leave_approval_chain=[{"kind": "reports_to"}])
        own = [{"kind": "any"}, {"kind": "any"}]

        self.assertEqual(self.effective(self.policy(own)), own)

    def test_a_null_chain_falls_back_to_the_school_default(self) -> None:
        configure_hr(self.tenant, default_leave_approval_chain=[{"kind": "reports_to"}])

        self.assertEqual(self.effective(self.policy(None)), [{"kind": "reports_to"}])

    def test_with_no_default_either_the_chain_is_any(self) -> None:
        self.assertEqual(self.effective(self.policy(None)), [{"kind": "any"}])

    def test_the_returned_chain_is_a_copy(self) -> None:
        policy = self.policy([{"kind": "any"}])

        self.effective(policy)[0]["kind"] = "reports_to"

        self.assertEqual(policy.approval_chain, [{"kind": "any"}])


class ResolvePolicyTests(HrAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.leave_type = LeaveTypeFactory(tenant=self.tenant, applies_to=LeaveAppliesTo.STAFF)
            self.dept_a = DepartmentFactory(tenant=self.tenant)
            self.dept_b = DepartmentFactory(tenant=self.tenant)
            self.in_a = StaffFactory(tenant=self.tenant, campus=self.campus, department=self.dept_a)
            self.in_b = StaffFactory(tenant=self.tenant, campus=self.campus, department=self.dept_b)

    def policy(self, name, **kwargs):
        with tenant_context(self.tenant.id):
            return LeavePolicyFactory(
                tenant=self.tenant, leave_type=self.leave_type, name=name, **kwargs
            )

    def resolve(self, staff, on=DAY):
        with tenant_context(self.tenant.id):
            return services.resolve_policy(staff=staff, leave_type=self.leave_type, on=on)

    def test_resolve_policy_picks_matching_applicability(self) -> None:
        self.policy("A", applicability={"department_ids": [str(self.dept_a.pk)]})
        policy_b = self.policy("B", applicability={"department_ids": [str(self.dept_b.pk)]})

        self.assertEqual(self.resolve(self.in_b).pk, policy_b.pk)
        self.assertEqual(self.resolve(self.in_a).name, "A")

    def test_resolve_policy_names_the_type_when_nothing_covers_the_person(self) -> None:
        self.policy("A", applicability={"department_ids": [str(self.dept_a.pk)]})

        with self.assertRaises(DomainRuleViolation) as caught:
            self.resolve(self.in_b)

        self.assertEqual(
            str(caught.exception.detail["leave_type_id"]),
            f"No leave policy covers you for '{self.leave_type.name}'.",
        )

    def test_a_policy_with_no_applicability_covers_everyone(self) -> None:
        policy = self.policy("All")

        self.assertEqual(self.resolve(self.in_a).pk, policy.pk)
        self.assertEqual(self.resolve(self.in_b).pk, policy.pk)

    def test_a_person_with_no_department_is_not_covered_by_a_department_policy(self) -> None:
        self.policy("A", applicability={"department_ids": [str(self.dept_a.pk)]})
        with tenant_context(self.tenant.id):
            nobody = StaffFactory(tenant=self.tenant, campus=self.campus)

        with self.assertRaises(DomainRuleViolation):
            self.resolve(nobody)

    def test_staff_type_and_campus_narrow_too(self) -> None:
        policy = self.policy(
            "Teachers here",
            applicability={"staff_types": ["teaching"], "campus_ids": [str(self.campus.pk)]},
        )
        with tenant_context(self.tenant.id):
            clerk = StaffFactory(tenant=self.tenant, campus=self.campus, staff_type="non_teaching")

        self.assertEqual(self.resolve(self.in_a).pk, policy.pk)
        with self.assertRaises(DomainRuleViolation):
            self.resolve(clerk)

    def test_dates_and_inactive_policies_are_respected(self) -> None:
        self.policy(
            "Old",
            effective_from=datetime.date(2020, 1, 1),
            effective_to=DAY - datetime.timedelta(days=1),
        )
        self.policy("Draft", is_active=False, effective_from=datetime.date(2025, 1, 1))
        current = self.policy("Current", effective_from=DAY, is_active=True)

        self.assertEqual(self.resolve(self.in_a).pk, current.pk)
        with self.assertRaises(DomainRuleViolation):
            self.resolve(self.in_a, on=datetime.date(2019, 1, 1))


class ApplicabilityOverlapTests(SimpleTestCase):
    def test_missing_null_and_unrelated_keys_mean_all(self) -> None:
        for first, second in (
            (None, None),
            ({}, {"department_ids": ["a"]}),
            ({"department_ids": None}, {"department_ids": ["a"]}),
            ({"department_ids": ["a"]}, {"staff_types": ["teaching"]}),
            ({"department_ids": ["a"]}, {"department_ids": ["a", "b"]}),
        ):
            with self.subTest(first=first, second=second):
                self.assertTrue(services.applicability_overlaps(first, second))

    def test_one_disjoint_dimension_separates(self) -> None:
        self.assertFalse(
            services.applicability_overlaps(
                {"department_ids": ["a"], "staff_types": ["teaching"]},
                {"department_ids": ["a"], "staff_types": ["non_teaching"]},
            )
        )
