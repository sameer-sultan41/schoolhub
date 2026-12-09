"""`/leave-types`: portal-readable reads, HR-keyed writes, a module gate chosen per `applies_to`."""

from __future__ import annotations

from rest_framework import status

from apps.attendance.models import LeaveAppliesTo, LeaveType
from apps.hr_leave.tests.base import HrAPITestCase
from apps.hr_leave.tests.factories import (
    LeavePolicyFactory,
    LeaveTypeFactory,
    UserFactory,
    authenticate,
    disable_feature,
    grant,
)
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

URL = "/api/v1/leave-types"


def detail(leave_type) -> str:
    return f"{URL}/{leave_type.pk}"


class LeaveTypeTestCase(HrAPITestCase):
    def make_type(self, **kwargs):
        with tenant_context(self.tenant.id):
            return LeaveTypeFactory(tenant=self.tenant, **kwargs)

    def count_types(self) -> int:
        with tenant_context(self.tenant.id):
            return LeaveType.objects.count()

    def code(self, response) -> str:
        return response.json()["error"]["code"]


class ReadTests(LeaveTypeTestCase):
    def test_guardian_still_lists_leave_types_with_hr_off(self) -> None:
        disable_feature(self.tenant, "module.hr")
        self.make_type(applies_to=LeaveAppliesTo.STUDENT, code="CASUAL")
        guardian = UserFactory(tenant=self.tenant)
        grant(
            guardian,
            "attendance.leave-request.view",
            scope=RecordScope.OWN,
            is_restricted_principal=True,
        )
        authenticate(self.client, guardian)

        response = self.client.get(URL)

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual([row["code"] for row in response.json()["data"]], ["CASUAL"])

    def test_a_deleted_type_is_not_listed(self) -> None:
        self.allow("attendance.leave-request.view")
        self.make_type(code="LIVE")
        gone = self.make_type(code="GONE")
        self.allow("hr.leave-type.delete")
        self.client.delete(detail(gone))

        codes = [row["code"] for row in self.client.get(URL).json()["data"]]

        self.assertEqual(codes, ["LIVE"])

    def test_reads_need_attendance_on(self) -> None:
        self.allow("attendance.leave-request.view")
        disable_feature(self.tenant, "module.attendance")

        response = self.client.get(URL)

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.code(response), "module_disabled")


class WriteGateTests(LeaveTypeTestCase):
    def body(self, **overrides) -> dict:
        return {"name": "Casual", "code": "cas", "applies_to": "staff", **overrides}

    def test_student_type_write_needs_only_attendance(self) -> None:
        self.allow("hr.leave-type.create")
        disable_feature(self.tenant, "module.hr")

        response = self.client.post(URL, self.body(applies_to="student"), format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        self.assertEqual(response.json()["data"]["code"], "CAS")

    def test_staff_type_write_403_module_disabled_when_hr_off(self) -> None:
        self.allow("hr.leave-type.create")
        disable_feature(self.tenant, "module.hr")

        for applies_to in ("staff", "both"):
            with self.subTest(applies_to=applies_to):
                response = self.client.post(URL, self.body(applies_to=applies_to), format="json")

                self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
                self.assertEqual(self.code(response), "module_disabled")
        self.assertEqual(self.count_types(), 0)

    def test_a_create_without_applies_to_is_a_both_type_and_needs_hr(self) -> None:
        self.allow("hr.leave-type.create")
        disable_feature(self.tenant, "module.hr")

        response = self.client.post(URL, {"name": "Casual", "code": "CAS"}, format="json")

        self.assertEqual(self.code(response), "module_disabled")

    def test_switching_student_type_to_both_needs_hr(self) -> None:
        self.allow("hr.leave-type.update")
        disable_feature(self.tenant, "module.hr")
        leave_type = self.make_type(applies_to=LeaveAppliesTo.STUDENT)

        response = self.client.patch(detail(leave_type), {"applies_to": "both"}, format="json")

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.code(response), "module_disabled")
        leave_type.refresh_from_db()
        self.assertEqual(leave_type.applies_to, LeaveAppliesTo.STUDENT)

    def test_a_staff_type_cannot_be_edited_with_hr_off_even_to_student_only(self) -> None:
        self.allow("hr.leave-type.update")
        disable_feature(self.tenant, "module.hr")
        leave_type = self.make_type(applies_to=LeaveAppliesTo.BOTH)

        response = self.client.patch(detail(leave_type), {"applies_to": "student"}, format="json")

        self.assertEqual(self.code(response), "module_disabled")

    def test_a_student_type_can_be_edited_with_hr_off(self) -> None:
        self.allow("hr.leave-type.update")
        disable_feature(self.tenant, "module.hr")
        leave_type = self.make_type(applies_to=LeaveAppliesTo.STUDENT)

        response = self.client.patch(detail(leave_type), {"name": "Renamed"}, format="json")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())

    def test_teacher_cannot_create_leave_type(self) -> None:
        # A teacher reads the catalogue to file their own leave; they hold no write key.
        self.allow("hr.leave-request.create", "attendance.leave-request.view")

        response = self.client.post(URL, self.body(), format="json")

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.code(response), "permission_denied")
        self.assertEqual(self.count_types(), 0)

    def test_each_write_needs_its_own_key(self) -> None:
        leave_type = self.make_type()
        self.allow("hr.leave-type.create")

        patched = self.client.patch(detail(leave_type), {"name": "X"}, format="json")
        deleted = self.client.delete(detail(leave_type))

        self.assertEqual(patched.status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(deleted.status_code, status.HTTP_403_FORBIDDEN)


class WriteRuleTests(LeaveTypeTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(
            "hr.leave-type.create",
            "hr.leave-type.update",
            "hr.leave-type.delete",
            "hr.leave-policy.create",
        )

    def test_create_and_patch_round_trip(self) -> None:
        created = self.client.post(
            URL,
            {
                "name": "Sick",
                "code": " sick ",
                "applies_to": "both",
                "is_paid": False,
                "requires_attachment": True,
                "max_consecutive_days": 5,
            },
            format="json",
        )
        pk = created.json()["data"]["id"]
        patched = self.client.patch(f"{URL}/{pk}", {"max_consecutive_days": None}, format="json")

        self.assertEqual(created.status_code, status.HTTP_201_CREATED, created.json())
        self.assertEqual(created.json()["data"]["code"], "SICK")
        self.assertEqual(patched.status_code, status.HTTP_200_OK, patched.json())
        self.assertIsNone(patched.json()["data"]["max_consecutive_days"])
        self.assertFalse(patched.json()["data"]["is_paid"])

    def test_a_duplicate_code_is_refused_but_a_deleted_types_code_is_free(self) -> None:
        taken = self.make_type(code="SICK")

        clash = self.client.post(URL, {"name": "Other", "code": "sick"}, format="json")
        self.client.delete(detail(taken))
        reuse = self.client.post(URL, {"name": "Other", "code": "sick"}, format="json")

        self.assertEqual(clash.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("code", self.field_errors(clash))
        self.assertEqual(reuse.status_code, status.HTTP_201_CREATED, reuse.json())

    def test_a_type_can_keep_its_own_code_on_patch(self) -> None:
        leave_type = self.make_type(code="SICK")

        response = self.client.patch(
            detail(leave_type), {"code": "sick", "name": "Sick leave"}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())

    def test_delete_is_soft_and_refused_while_a_policy_uses_the_type(self) -> None:
        used = self.make_type()
        free = self.make_type()
        with tenant_context(self.tenant.id):
            LeavePolicyFactory(tenant=self.tenant, leave_type=used)

        refused = self.client.delete(detail(used))
        deleted = self.client.delete(detail(free))

        self.assertEqual(refused.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(deleted.status_code, status.HTTP_204_NO_CONTENT)
        with tenant_context(self.tenant.id):
            self.assertTrue(LeaveType.objects.filter(pk=used.pk).exists())
            self.assertFalse(LeaveType.objects.alive().filter(pk=free.pk).exists())
            self.assertTrue(LeaveType.objects.filter(pk=free.pk).exists())

    def test_a_type_with_a_policy_cannot_become_student_only(self) -> None:
        leave_type = self.make_type(applies_to=LeaveAppliesTo.BOTH)
        with tenant_context(self.tenant.id):
            LeavePolicyFactory(tenant=self.tenant, leave_type=leave_type)

        response = self.client.patch(detail(leave_type), {"applies_to": "student"}, format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("applies_to", self.field_errors(response))

    def test_the_rules_of_the_fields(self) -> None:
        for body in (
            {"name": "A", "code": "A", "applies_to": "nobody"},
            {"name": "A", "code": "A", "max_consecutive_days": 0},
            {"name": "", "code": "A"},
            {"name": "A"},
        ):
            with self.subTest(body=body):
                response = self.client.post(URL, body, format="json")

                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
