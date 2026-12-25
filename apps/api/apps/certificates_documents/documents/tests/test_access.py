"""Who reaches which document: permission keys, record scope and the module flag."""

from __future__ import annotations

from apps.certificates_documents.documents.tests.base import (
    DOCUMENTS,
    GENERATE,
    PREPARER_KEYS,
    STUDENT_VIEW,
    VIEW,
    DocumentAPITestCase,
)
from apps.certificates_documents.models import DocumentStatus
from apps.certificates_documents.tests.factories import (
    CampusFactory,
    StaffFactory,
    StudentFactory,
    UserFactory,
    disable_feature,
    grant,
)
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context


class PermissionTests(DocumentAPITestCase):
    def test_the_view_key_reads_and_does_not_write(self) -> None:
        template = self.template()
        document = self.document(template)

        self.assertEqual(self.client.get(DOCUMENTS).status_code, 403)
        self.allow(VIEW, STUDENT_VIEW)

        self.assertEqual(self.client.get(DOCUMENTS).status_code, 200)
        self.assertEqual(self.client.get(f"{DOCUMENTS}/{document.pk}").status_code, 200)
        self.assertEqual(self.preview(document).status_code, 200)
        self.assertEqual(self.create(template).status_code, 403)
        self.assertEqual(self.edit(document, {"purpose": "x"}).status_code, 403)
        self.assertEqual(self.cancel(document).status_code, 403)

        self.allow(GENERATE)
        self.assertEqual(self.create(template).status_code, 201)

    def test_a_caller_who_cannot_see_students_cannot_prepare_for_one(self) -> None:
        self.allow(VIEW, GENERATE)

        self.assertEqual(self.create(self.template()).status_code, 404)

    def test_the_module_flag_closes_every_route(self) -> None:
        self.allow(*PREPARER_KEYS)
        template = self.template()
        document = self.document(template)
        disable_feature(self.tenant, "module.certificates")

        for response in (
            self.client.get(DOCUMENTS),
            self.client.get(f"{DOCUMENTS}/{document.pk}"),
            self.create(template),
            self.edit(document, {"purpose": "x"}),
            self.preview(document),
            self.cancel(document),
        ):
            self.assertEqual(response.status_code, 403)
            self.assertEqual(response.json()["error"]["code"], "module_disabled")


class RecordScopeTests(DocumentAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        user, self.teacher = self.class_teacher()
        self.teacher_client = self.bearer_client(user)
        self.shared_template = self.template()

    def test_class_teacher_cannot_generate_outside_own_section(self) -> None:
        outsider = self.outsider()

        own = self.create(self.shared_template, client=self.teacher_client)
        other = self.create(
            self.shared_template, client=self.teacher_client, student_id=str(outsider.pk)
        )

        self.assertEqual(own.status_code, 201, own.json())
        self.assertEqual(other.status_code, 404, other.json())
        self.assertEqual(self.document_count(), 1)

    def test_a_class_teacher_cannot_reach_a_document_outside_their_section(self) -> None:
        mine = self.document(self.shared_template)
        other = self.document(self.shared_template, student=self.outsider())
        client = self.teacher_client

        for document, expected in ((mine, 200), (other, 404)):
            with self.subTest(expected=expected):
                detail = client.get(f"{DOCUMENTS}/{document.pk}")
                self.assertEqual(detail.status_code, expected)
                self.assertEqual(self.preview(document, client=client).status_code, expected)
                edited = self.edit(document, {"purpose": "x"}, client=client)
                self.assertEqual(edited.status_code, expected)
                self.assertEqual(self.cancel(document, client=client).status_code, expected)
        self.assertEqual(self.stored(other.pk).status, DocumentStatus.DRAFT)
        listed = [row["id"] for row in client.get(DOCUMENTS).json()["data"]]
        self.assertEqual(listed, [str(mine.pk)])

    def test_a_class_teacher_cannot_write_a_letter_for_someone_who_reports_to_them(self) -> None:
        """They may see the colleague, but could never open the letter again."""
        with tenant_context(self.tenant.id):
            report = StaffFactory(
                tenant=self.tenant, campus=self.campus, reports_to_id=self.teacher.pk
            )

        response = self.create(
            self.staff_template(), client=self.teacher_client, staff_id=str(report.pk)
        )

        self.assertEqual(response.status_code, 404, response.json())
        self.assertEqual(self.document_count(), 0)

    def test_a_campus_role_prepares_for_its_own_campus_only(self) -> None:
        user = UserFactory(tenant=self.tenant)
        grant(user, *PREPARER_KEYS, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        client = self.bearer_client(user)
        with tenant_context(self.tenant.id):
            elsewhere = CampusFactory(tenant=self.tenant)
            student = StudentFactory(tenant=self.tenant, campus=elsewhere)
            colleague = StaffFactory(tenant=self.tenant, campus=elsewhere)
        letter = self.staff_template()

        for response, expected in (
            (self.create(self.shared_template, client=client), 201),
            (self.create(self.shared_template, client=client, student_id=str(student.pk)), 404),
            (self.create(letter, client=client, staff_id=str(self.staff.pk)), 201),
            (self.create(letter, client=client, staff_id=str(colleague.pk)), 404),
        ):
            self.assertEqual(response.status_code, expected, response.json())

    def test_a_wide_view_role_does_not_widen_who_a_teacher_prepares_for(self) -> None:
        outsider = self.outsider()
        user = UserFactory(tenant=self.tenant)
        grant(user, VIEW, STUDENT_VIEW)
        grant(user, GENERATE, scope=RecordScope.ASSIGNED)

        response = self.create(
            self.shared_template, client=self.bearer_client(user), student_id=str(outsider.pk)
        )

        self.assertEqual(response.status_code, 404, response.json())
