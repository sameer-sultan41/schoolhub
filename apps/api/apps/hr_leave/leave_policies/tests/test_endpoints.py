"""`/leave-policies`: validation, the overlap rule, the effective chain."""

from __future__ import annotations

import uuid

from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework import status

from apps.attendance.models import LeaveAppliesTo, LeavePolicy
from apps.hr_leave.tests.base import HrAPITestCase
from apps.hr_leave.tests.factories import (
    LeavePolicyFactory,
    LeaveTypeFactory,
    UserFactory,
    authenticate,
    configure_hr,
    disable_feature,
    grant,
)
from apps.school_organization.tests.factories import DepartmentFactory, grant_default_role
from apps.staff_management.tests.factories import DesignationFactory
from core.rbac.models import Role
from core.tenancy.context import tenant_context

URL = "/api/v1/leave-policies"


class PolicyTestCase(HrAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow("hr.leave-type.create", "hr.leave-policy.create", "hr.leave-policy.update")
        with tenant_context(self.tenant.id):
            self.leave_type = LeaveTypeFactory(tenant=self.tenant, applies_to=LeaveAppliesTo.BOTH)
            self.dept_a = DepartmentFactory(tenant=self.tenant)
            self.dept_b = DepartmentFactory(tenant=self.tenant)

    def body(self, **overrides) -> dict:
        return {
            "leave_type_id": str(self.leave_type.pk),
            "name": "Standard",
            "annual_quota_days": "12.0",
            "effective_from": "2026-01-01",
            **overrides,
        }

    def post(self, **overrides):
        return self.client.post(URL, self.body(**overrides), format="json")

    def make_policy(self, **kwargs) -> LeavePolicy:
        with tenant_context(self.tenant.id):
            return LeavePolicyFactory(tenant=self.tenant, leave_type=self.leave_type, **kwargs)


class CreateAndReadTests(PolicyTestCase):
    def test_policy_requires_staff_applicable_type(self) -> None:
        with tenant_context(self.tenant.id):
            student_only = LeaveTypeFactory(tenant=self.tenant, applies_to=LeaveAppliesTo.STUDENT)

        response = self.post(leave_type_id=str(student_only.pk))

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("leave_type_id", self.field_errors(response))

    def test_a_deleted_leave_type_cannot_get_a_policy(self) -> None:
        with tenant_context(self.tenant.id):
            deleted = LeaveTypeFactory(
                tenant=self.tenant, applies_to=LeaveAppliesTo.BOTH, deleted_at=timezone.now()
            )

        response = self.post(leave_type_id=str(deleted.pk))

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("leave_type_id", self.field_errors(response))
        with tenant_context(self.tenant.id):
            self.assertFalse(LeavePolicy.objects.filter(leave_type=deleted).exists())

    def test_create_read_and_patch_round_trip(self) -> None:
        created = self.post(
            applicability={"department_ids": [str(self.dept_a.pk)], "staff_types": ["teaching"]},
            carry_forward_max_days="2.5",
            min_notice_days=2,
        )
        pk = created.json()["data"]["id"]
        patched = self.client.patch(f"{URL}/{pk}", {"annual_quota_days": "14.5"}, format="json")
        fetched = self.client.get(f"{URL}/{pk}")

        self.assertEqual(created.status_code, status.HTTP_201_CREATED, created.json())
        self.assertEqual(patched.status_code, status.HTTP_200_OK, patched.json())
        data = fetched.json()["data"]
        self.assertEqual(data["annual_quota_days"], "14.5")
        self.assertEqual(data["leave_type_name"], self.leave_type.name)
        self.assertEqual(
            data["applicability"],
            {"department_ids": [str(self.dept_a.pk)], "staff_types": ["teaching"]},
        )
        self.assertEqual(len(self.client.get(URL).json()["data"]), 1)

    def test_a_policy_without_a_chain_reports_the_school_default(self) -> None:
        pk = self.post().json()["data"]["id"]
        before = self.client.get(f"{URL}/{pk}").json()["data"]
        configure_hr(self.tenant, default_leave_approval_chain=[{"kind": "reports_to"}])
        after = self.client.get(f"{URL}/{pk}").json()["data"]

        self.assertIsNone(before["approval_chain"])
        self.assertEqual(before["effective_approval_chain"], [{"kind": "any"}])
        self.assertEqual(after["effective_approval_chain"], [{"kind": "reports_to"}])

    def test_a_chain_is_validated_and_null_clears_it(self) -> None:
        with tenant_context(self.tenant.id):
            role = Role.objects.create(tenant=self.tenant, slug="head", name="Head")
        chain = [{"kind": "reports_to"}, {"kind": "role", "role_id": str(role.pk)}]

        created = self.post(approval_chain=chain)
        pk = created.json()["data"]["id"]
        cleared = self.client.patch(f"{URL}/{pk}", {"approval_chain": None}, format="json")
        refused = self.post(
            name="Bad",
            effective_from="2030-01-01",
            approval_chain=[{"kind": "any"}, {"kind": "reports_to"}],
        )

        self.assertEqual(created.json()["data"]["approval_chain"], chain)
        self.assertIsNone(cleared.json()["data"]["approval_chain"])
        self.assertEqual(refused.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("approval_chain", self.field_errors(refused))

    def test_the_rules_of_the_fields(self) -> None:
        bad = (
            {"annual_quota_days": "-1"},
            {"annual_quota_days": "12.3"},
            {"carry_forward_max_days": "0.4"},
            {"effective_to": "2025-12-31"},
            {"applicability": {"department_ids": []}},
            {"applicability": {"department_ids": [str(uuid.uuid4())]}},
            {"applicability": {"staff_types": ["alien"]}},
            {"approval_chain": []},
        )
        for overrides in bad:
            with self.subTest(overrides=overrides):
                response = self.post(**overrides)

                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_the_leave_type_of_an_existing_policy_cannot_change(self) -> None:
        pk = self.post().json()["data"]["id"]
        with tenant_context(self.tenant.id):
            other = LeaveTypeFactory(tenant=self.tenant, applies_to=LeaveAppliesTo.STAFF)

        response = self.client.patch(f"{URL}/{pk}", {"leave_type_id": str(other.pk)}, format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("leave_type_id", self.field_errors(response))

    def test_there_is_no_delete_or_put(self) -> None:
        pk = self.post().json()["data"]["id"]

        self.assertEqual(
            self.client.delete(f"{URL}/{pk}").status_code, status.HTTP_405_METHOD_NOT_ALLOWED
        )
        self.assertEqual(
            self.client.put(f"{URL}/{pk}", self.body(), format="json").status_code,
            status.HTTP_405_METHOD_NOT_ALLOWED,
        )

    def test_writes_need_the_policy_keys(self) -> None:
        pk = self.post().json()["data"]["id"]
        reader = UserFactory(tenant=self.tenant)
        grant(reader, "hr.leave-type.create")
        authenticate(self.client, reader)

        created = self.post(name="Second")
        patched = self.client.patch(f"{URL}/{pk}", {"name": "X"}, format="json")
        listed = self.client.get(URL)

        self.assertEqual(created.status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(patched.status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(listed.status_code, status.HTTP_200_OK)

    def test_both_modules_must_be_on(self) -> None:
        disable_feature(self.tenant, "module.attendance")

        response = self.client.get(URL)

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(response.json()["error"]["code"], "module_disabled")


class DeletedApplicabilityTests(PolicyTestCase):
    """A policy keeps naming a department deleted after it was saved (hr-leave §11)."""

    def setUp(self) -> None:
        super().setUp()
        both = [str(self.dept_a.pk), str(self.dept_b.pk)]
        created = self.post(applicability={"department_ids": both})
        self.assertEqual(created.status_code, status.HTTP_201_CREATED, created.json())
        self.pk = created.json()["data"]["id"]
        with tenant_context(self.tenant.id):
            self.dept_b.deleted_at = timezone.now()
            self.dept_b.save(update_fields=["deleted_at"])

    def patch(self, department_ids: list[str], **fields):
        body = {"applicability": {"department_ids": department_ids}, **fields}
        return self.client.patch(f"{URL}/{self.pk}", body, format="json")

    def stored_departments(self) -> list[str]:
        with tenant_context(self.tenant.id):
            return LeavePolicy.objects.get(pk=self.pk).applicability["department_ids"]

    def test_an_unrelated_edit_keeps_the_stored_deleted_id(self) -> None:
        both = [str(self.dept_a.pk), str(self.dept_b.pk)]

        response = self.patch(both, annual_quota_days="14.0")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(self.stored_departments(), both)

    def test_a_newly_added_unknown_id_is_still_refused(self) -> None:
        unknown = str(uuid.uuid4())

        response = self.patch([str(self.dept_a.pk), str(self.dept_b.pk), unknown])

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("applicability", self.field_errors(response))

    def test_a_removed_deleted_id_cannot_be_added_back(self) -> None:
        removed = self.patch([str(self.dept_a.pk)])
        readded = self.patch([str(self.dept_a.pk), str(self.dept_b.pk)])

        self.assertEqual(removed.status_code, status.HTTP_200_OK, removed.json())
        self.assertEqual(readded.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.stored_departments(), [str(self.dept_a.pk)])

    def test_a_new_policy_cannot_name_a_deleted_id(self) -> None:
        response = self.post(
            name="Other",
            effective_from="2030-01-01",
            applicability={"department_ids": [str(self.dept_b.pk)]},
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("applicability", self.field_errors(response))


class ApproverRolesTests(PolicyTestCase):
    def ids(self) -> set[str]:
        response = self.client.get(f"{URL}/approver-roles", {"page_size": 100})
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        return {row["id"] for row in response.json()["data"]}

    def test_lists_exactly_the_roles_a_role_step_accepts(self) -> None:
        mine = Role.objects.create(tenant=self.tenant, slug="head", name="Head of section")
        shared = Role.objects.create(tenant=None, slug="shared-default", name="Shared")
        refused = [
            Role.objects.create(tenant=None, slug="plat", name="Plat", is_platform=True),
            Role.objects.create(
                tenant=self.tenant, slug="portal", name="Portal", is_restricted_principal=True
            ),
            Role.objects.create(
                tenant=self.tenant, slug="gone", name="Gone", deleted_at=timezone.now()
            ),
        ]

        listed = self.ids()

        self.assertTrue({str(mine.pk), str(shared.pk)} <= listed)
        self.assertFalse({str(role.pk) for role in refused} & listed)
        # Every listed role is one a chain accepts: the list and the validator share one rule.
        chain = [{"kind": "role", "role_id": role_id} for role_id in sorted(listed)[:5]]
        self.assertEqual(self.post(approval_chain=chain).status_code, status.HTTP_201_CREATED)

    def test_a_school_owner_editing_the_default_chain_lists_the_roles(self) -> None:
        # school_owner holds `school.settings.update` (PATCH /hr-settings) but no policy key.
        owner = UserFactory(tenant=self.tenant)
        grant_default_role(owner, "school_owner")
        authenticate(self.client, owner)

        response = self.client.get(f"{URL}/approver-roles")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())

    def test_each_chain_write_key_alone_lists_the_roles(self) -> None:
        # Spelled out, not read from `CHAIN_EDITORS`, so dropping a key from the gate fails here.
        for key in (
            "hr.leave-policy.create",
            "hr.leave-policy.update",
            "hr.settings.update",
            "school.settings.update",
        ):
            with self.subTest(key=key):
                editor = UserFactory(tenant=self.tenant)
                grant(editor, key)
                authenticate(self.client, editor)

                response = self.client.get(f"{URL}/approver-roles")

                self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())

    def test_reading_the_school_settings_does_not_list_the_roles(self) -> None:
        reader = UserFactory(tenant=self.tenant)
        grant(reader, "school.settings.view")
        authenticate(self.client, reader)

        response = self.client.get(f"{URL}/approver-roles")

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_listing_needs_the_chain_write_key(self) -> None:
        reader = UserFactory(tenant=self.tenant)
        grant(reader, "hr.leave-type.create")
        authenticate(self.client, reader)

        response = self.client.get(f"{URL}/approver-roles")

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)


class OverlapTests(PolicyTestCase):
    def test_the_overlap_check_takes_a_no_key_lock_on_the_leave_type(self) -> None:
        """`FOR UPDATE` would also block every balance or request insert that references the
        type; `FOR NO KEY UPDATE` still serialises two policy saves for it."""
        with CaptureQueriesContext(connection) as queries:
            response = self.post()

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        locking = [q["sql"] for q in queries if '"leave_types"' in q["sql"] and " FOR " in q["sql"]]
        self.assertEqual(len(locking), 1, locking)
        self.assertTrue(locking[0].rstrip().endswith("FOR NO KEY UPDATE"), locking[0])

    def test_overlapping_policies_refused(self) -> None:
        self.assertEqual(self.post().status_code, status.HTTP_201_CREATED)

        response = self.post(name="Second", effective_from="2026-06-01")

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertIn("effective_from", self.field_errors(response))

    def test_disjoint_department_policies_allowed(self) -> None:
        first = self.post(applicability={"department_ids": [str(self.dept_a.pk)]})
        second = self.post(name="B", applicability={"department_ids": [str(self.dept_b.pk)]})

        self.assertEqual(first.status_code, status.HTTP_201_CREATED, first.json())
        self.assertEqual(second.status_code, status.HTTP_201_CREATED, second.json())

    def test_a_dimension_named_by_only_one_policy_does_not_separate_them(self) -> None:
        self.post(applicability={"department_ids": [str(self.dept_a.pk)]})

        response = self.post(name="Everyone")

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)

    def test_sets_that_share_a_member_still_collide(self) -> None:
        both = [str(self.dept_a.pk), str(self.dept_b.pk)]
        self.post(applicability={"department_ids": both})

        response = self.post(name="B", applicability={"department_ids": [str(self.dept_b.pk)]})

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)

    def test_one_separating_dimension_is_enough(self) -> None:
        both = [str(self.dept_a.pk), str(self.dept_b.pk)]
        self.post(applicability={"department_ids": both, "staff_types": ["teaching"]})

        response = self.post(
            name="Admin staff",
            applicability={"department_ids": both, "staff_types": ["non_teaching"]},
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())

    def test_ranges_that_do_not_overlap_are_allowed_and_touching_ones_are_not(self) -> None:
        self.post(effective_from="2026-01-01", effective_to="2026-06-30")

        later = self.post(name="H2", effective_from="2026-07-01")
        touching = self.post(name="Touch", effective_from="2026-06-30", effective_to="2026-06-30")

        self.assertEqual(later.status_code, status.HTTP_201_CREATED, later.json())
        self.assertEqual(touching.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)

    def test_an_open_ended_policy_blocks_every_later_start(self) -> None:
        self.post(effective_from="2026-01-01")

        response = self.post(name="Far", effective_from="2040-01-01")

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)

    def test_an_inactive_policy_collides_with_nothing(self) -> None:
        self.post()

        response = self.post(name="Draft", is_active=False)

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())

    def test_a_policy_of_another_leave_type_never_collides(self) -> None:
        self.post()
        with tenant_context(self.tenant.id):
            other = LeaveTypeFactory(tenant=self.tenant, applies_to=LeaveAppliesTo.STAFF)

        response = self.post(leave_type_id=str(other.pk))

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())

    def test_editing_a_policy_does_not_collide_with_itself_but_reactivating_can(self) -> None:
        first = self.post(is_active=False).json()["data"]["id"]
        self.post(name="Live")

        own_edit = self.client.patch(f"{URL}/{first}", {"name": "Renamed"}, format="json")
        reactivated = self.client.patch(f"{URL}/{first}", {"is_active": True}, format="json")

        self.assertEqual(own_edit.status_code, status.HTTP_200_OK, own_edit.json())
        self.assertEqual(reactivated.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)

    def test_a_designation_dimension_separates_too(self) -> None:
        with tenant_context(self.tenant.id):
            head = DesignationFactory(tenant=self.tenant)
            clerk = DesignationFactory(tenant=self.tenant)

        first = self.post(applicability={"designation_ids": [str(head.pk)]})
        second = self.post(name="Clerks", applicability={"designation_ids": [str(clerk.pk)]})

        self.assertEqual(first.status_code, status.HTTP_201_CREATED, first.json())
        self.assertEqual(second.status_code, status.HTTP_201_CREATED, second.json())
