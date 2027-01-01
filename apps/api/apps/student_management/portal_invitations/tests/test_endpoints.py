"""`GET /guardian-invitations`, `/summary` and `/selection`."""

from __future__ import annotations

from unittest.mock import patch

from django.db import connection
from django.test.utils import CaptureQueriesContext
from rest_framework import status

from apps.school_organization.tests.factories import CampusFactory, grant
from apps.student_management.models import (
    EnrollmentStatus,
    Student,
    StudentEnrollment,
    StudentStatus,
)
from apps.student_management.portal_invitations import viewset
from apps.student_management.portal_invitations.review import review_version
from apps.student_management.portal_invitations.tests.base import PortalInvitationTestCase
from apps.student_management.tests.factories import StudentGuardianFactory
from apps.student_management.tests.portal_helpers import (
    INVITE_KEY,
    enrolled_student,
    linked_guardian,
)
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

URL = "/api/v1/guardian-invitations"
GUARDIAN_VIEW = "students.guardian.view"


class GuardianInvitationTests(PortalInvitationTestCase):
    def data(self, path: str = "", **params):
        response = self.client.get(f"{URL}{path}", params)
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        return response.json()["data"]

    def ids(self, **params) -> list[str]:
        return [row["id"] for row in self.data(**params)]

    def allow_campus(self, campus) -> None:
        grant(self.user, INVITE_KEY, GUARDIAN_VIEW, scope=RecordScope.CAMPUS, scope_ref=campus.pk)

    def test_a_row_shows_the_guardian_and_the_children_it_opens(self) -> None:
        self.allow(INVITE_KEY, GUARDIAN_VIEW)
        guardian = self.guardian()
        with tenant_context(self.tenant.id):
            placed = StudentEnrollment.objects.select_related("school_class", "section").get(
                student=self.student
            )

        (row,) = self.data()

        self.assertEqual(row["id"], str(guardian.pk))
        self.assertEqual(row["email"], "parent@example.test")
        self.assertEqual((row["state"], row["problem"]), ("ready", None))
        self.assertEqual(row["portal_status"], "none")
        self.assertFalse(row["has_other_children"])
        self.assertEqual(
            row["children"],
            [
                {
                    "id": str(self.student.pk),
                    "name": self.student.full_name,
                    "class_name": placed.school_class.name,
                    "section_name": placed.section.name,
                    "has_portal_access": True,
                }
            ],
        )

    def test_a_former_pupil_the_account_opens_is_listed_without_a_class(self) -> None:
        self.allow(INVITE_KEY, GUARDIAN_VIEW)
        guardian = self.guardian()
        with tenant_context(self.tenant.id):
            left = enrolled_student(self.tenant, self.campus)
            StudentGuardianFactory(tenant=self.tenant, student=left, guardian=guardian)
            Student.objects.filter(pk=left.pk).update(status=StudentStatus.WITHDRAWN)
            StudentEnrollment.objects.filter(student=left).update(status=EnrollmentStatus.WITHDRAWN)

        (row,) = self.data()

        classes = {child["id"]: child["class_name"] for child in row["children"]}
        self.assertIsNone(classes[str(left.pk)])
        self.assertIsNotNone(classes[str(self.student.pk)])

    def test_a_guardian_with_two_children_is_listed_and_counted_once(self) -> None:
        # At campus scope, whose join is what would repeat the row.
        self.allow_campus(self.campus)
        guardian = self.guardian()
        with tenant_context(self.tenant.id):
            sibling = enrolled_student(self.tenant, self.campus)
            StudentGuardianFactory(tenant=self.tenant, student=sibling, guardian=guardian)

        self.assertEqual(self.ids(), [str(guardian.pk)])
        self.assertEqual(self.data("/summary")["states"]["ready"], 1)
        self.assertEqual(self.data("/selection")["total"], 1)

    def test_a_campus_user_sees_only_their_guardians_and_children(self) -> None:
        self.allow_campus(self.campus)
        guardian = self.guardian()
        with tenant_context(self.tenant.id):
            elsewhere = enrolled_student(self.tenant, CampusFactory(tenant=self.tenant))
            linked_guardian(self.tenant, elsewhere, email="far@example.test")
            StudentGuardianFactory(tenant=self.tenant, student=elsewhere, guardian=guardian)

        (row,) = self.data()

        self.assertEqual(row["id"], str(guardian.pk))
        self.assertEqual([child["id"] for child in row["children"]], [str(self.student.pk)])
        self.assertTrue(row["has_other_children"])
        # The unseen child is part of what is approved, so it is part of the version.
        both = review_version(guardian, child_ids=[self.student.pk, elsewhere.pk])
        self.assertEqual(row["version"], both)
        (selected,) = self.data("/selection")["items"]
        self.assertEqual((selected["version"], selected["has_other_children"]), (both, True))

    def test_a_child_with_access_off_is_shown_as_not_opened(self) -> None:
        self.allow(INVITE_KEY, GUARDIAN_VIEW)
        guardian = self.guardian(has_portal_access=False)

        (row,) = self.data()

        self.assertEqual(row["problem"], "not_eligible")
        self.assertEqual(
            [(child["id"], child["has_portal_access"]) for child in row["children"]],
            [(str(self.student.pk), False)],
        )
        self.assertFalse(row["has_other_children"])
        self.assertEqual(row["version"], review_version(guardian, child_ids=[]))

    def test_one_child_must_match_every_filter(self) -> None:
        self.allow(INVITE_KEY, GUARDIAN_VIEW)
        guardian = self.guardian()
        with tenant_context(self.tenant.id):
            far = CampusFactory(tenant=self.tenant)
            elsewhere = enrolled_student(self.tenant, far)
            StudentGuardianFactory(tenant=self.tenant, student=elsewhere, guardian=guardian)
            here = StudentEnrollment.objects.get(student=self.student)
            there = StudentEnrollment.objects.get(student=elsewhere)

        self.assertEqual(self.ids(campus_id=far.pk, class_id=here.school_class_id), [])
        self.assertEqual(
            self.ids(campus_id=far.pk, class_id=there.school_class_id), [str(guardian.pk)]
        )

    def test_a_filter_does_not_reveal_a_child_out_of_reach(self) -> None:
        self.allow_campus(self.campus)
        guardian = self.guardian()
        with tenant_context(self.tenant.id):
            far = CampusFactory(tenant=self.tenant)
            elsewhere = enrolled_student(self.tenant, far)
            StudentGuardianFactory(tenant=self.tenant, student=elsewhere, guardian=guardian)
            placed = StudentEnrollment.objects.get(student=elsewhere)

        self.assertEqual(self.ids(campus_id=far.pk), [])
        self.assertEqual(self.ids(class_id=placed.school_class_id), [])

    def test_class_and_section_filters_use_the_current_enrolment(self) -> None:
        self.allow(INVITE_KEY, GUARDIAN_VIEW)
        guardian = self.guardian()
        with tenant_context(self.tenant.id):
            other = enrolled_student(self.tenant, self.campus)
            linked_guardian(self.tenant, other, email="other@example.test")
            placed = StudentEnrollment.objects.get(student=self.student)

        filters = {"class_id": placed.school_class_id, "section_id": placed.section_id}
        for name, value in filters.items():
            with self.subTest(filter=name):
                self.assertEqual(self.ids(**{name: value}), [str(guardian.pk)])
        with tenant_context(self.tenant.id):
            StudentEnrollment.objects.filter(pk=placed.pk).update(status=EnrollmentStatus.PROMOTED)
        self.assertEqual(self.ids(**filters), [])

    def test_the_selection_equals_the_sendable_rows_of_the_list(self) -> None:
        self.allow(INVITE_KEY, GUARDIAN_VIEW)
        self.guardian("ready@example.test")
        self.pending(self.guardian("late@example.test"), hours=-1)
        self.pending(self.guardian("live@example.test"))
        self.guardian(None)

        fields = ("id", "version", "has_other_children")
        sendable = [
            {field: row[field] for field in fields}
            for row in self.data()
            if row["state"] in ("ready", "resend")
        ]
        selection = self.data("/selection")

        self.assertEqual(len(sendable), 2)
        self.assertCountEqual(selection["items"], sendable)
        self.assertEqual(selection["total"], 2)

    def test_summary_counts_match_the_list(self) -> None:
        self.allow(INVITE_KEY, GUARDIAN_VIEW)
        self.guardian("ready@example.test")
        self.pending(self.guardian("live@example.test"))
        self.guardian(None)
        self.guardian("same@example.test")
        self.guardian("same@example.test")

        summary = self.data("/summary")

        for state, count in summary["states"].items():
            with self.subTest(state=state):
                self.assertEqual(len(self.ids(state=state)), count)
        for problem, count in summary["problems"].items():
            with self.subTest(problem=problem):
                self.assertEqual(len(self.ids(problem=problem)), count)
        self.assertEqual(summary["problems"]["email_shared"], 2)
        self.assertEqual(sum(summary["states"].values()), 5)
        self.assertEqual(self.data("/summary", state="ready", problem="no_email"), summary)

    def test_too_large_a_selection_is_refused(self) -> None:
        self.allow(INVITE_KEY, GUARDIAN_VIEW)
        self.guardian("one@example.test")
        self.guardian("two@example.test")

        with patch.object(viewset, "MAX_GUARDIANS_PER_SEND", 2):
            self.assertEqual(self.data("/selection")["total"], 2)
        with patch.object(viewset, "MAX_GUARDIANS_PER_SEND", 1):
            response = self.client.get(f"{URL}/selection")

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)

    def test_without_the_invite_key_it_is_403(self) -> None:
        self.allow(GUARDIAN_VIEW)

        for path in ("", "/summary", "/selection"):
            with self.subTest(path=path):
                response = self.client.get(f"{URL}{path}")
                self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_without_the_guardian_view_key_nothing_is_listed(self) -> None:
        self.allow(INVITE_KEY)
        self.guardian()

        self.assertEqual(self.ids(), [])
        self.assertEqual(self.data("/selection")["items"], [])

    def test_the_list_uses_the_same_queries_for_one_and_ten_rows(self) -> None:
        self.allow(INVITE_KEY, GUARDIAN_VIEW)

        def add(count: int) -> None:
            with tenant_context(self.tenant.id):
                for _ in range(count):
                    linked_guardian(
                        self.tenant, enrolled_student(self.tenant, self.campus), email=None
                    )

        def queries() -> int:
            with CaptureQueriesContext(connection) as captured:
                self.data()
            return len(captured)

        add(1)
        queries()  # warms the permission and feature caches
        baseline = queries()
        add(9)

        self.assertEqual(queries(), baseline)

    def test_no_read_lets_postgresql_compile_its_query(self) -> None:
        self.allow(INVITE_KEY, GUARDIAN_VIEW)

        for path in ("", "/summary", "/selection"):
            with self.subTest(path=path), connection.cursor() as cursor:
                cursor.execute("SET LOCAL jit = on")
                self.data(path)
                cursor.execute("SHOW jit")
                self.assertEqual(cursor.fetchone(), ("off",))


class ModuleOffTests(PortalInvitationTestCase):
    def test_module_off_is_403(self) -> None:
        from core.tenancy.models import TenantFeatureOverride

        self.allow(INVITE_KEY, GUARDIAN_VIEW)
        with tenant_context(self.tenant.id):
            override = TenantFeatureOverride.objects.get(feature_flag__key="module.students")
            override.enabled = False
            override.save()

        self.assertEqual(self.client.get(URL).status_code, status.HTTP_403_FORBIDDEN)
