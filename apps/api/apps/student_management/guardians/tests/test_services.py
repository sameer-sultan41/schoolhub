"""`create_guardian`, the one write path for a new guardian (`POST /guardians` and D11)."""

from __future__ import annotations

from unittest import mock

from apps.student_management.models import Guardian
from apps.student_management.tests.base import StudentManagementAPITestCase
from core.tenancy.context import tenant_context


class CreateGuardianTests(StudentManagementAPITestCase):
    def test_create_guardian_writes_the_row_with_tenant_and_actor(self) -> None:
        from apps.student_management.guardians.services import create_guardian

        with tenant_context(self.tenant.id):
            guardian = create_guardian(
                first_name="Sara",
                last_name="Khan",
                phone="+923001112233",
                email=None,
                actor_id=self.user.pk,
                tenant_id=self.tenant.pk,
            )
            stored = Guardian.objects.get(pk=guardian.pk)

        self.assertEqual((stored.first_name, stored.last_name), ("Sara", "Khan"))
        self.assertEqual(stored.phone, "+923001112233")
        self.assertIsNone(stored.email)
        self.assertEqual(stored.custom_fields, {})
        self.assertEqual(stored.tenant_id, self.tenant.pk)
        self.assertEqual((stored.created_by, stored.updated_by), (self.user.pk, self.user.pk))

    def test_the_guardian_endpoint_creates_through_the_service(self) -> None:
        from apps.student_management.guardians import services

        self.allow("students.guardian.create")
        with mock.patch.object(services, "create_guardian", wraps=services.create_guardian) as spy:
            response = self.client.post(
                "/api/v1/guardians",
                {"first_name": "Amina", "last_name": "Khan", "phone": "+923001234567"},
                format="json",
            )

        self.assertEqual(response.status_code, 201, response.json())
        spy.assert_called_once()
        self.assertEqual(spy.call_args.kwargs["actor_id"], self.user.pk)
